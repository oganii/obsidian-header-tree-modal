/* Header Tree Modal - plain JS, no build step required */
const { Plugin, PluginSettingTab, Setting, Modal, Notice, MarkdownRenderer, MarkdownView, Component } = require("obsidian");

class HeaderTreeSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName("モーダルの横幅 (px)")
      .setDesc("400〜1800。次にモーダルを開いた時に反映されます。")
      .addSlider((s) =>
        s
          .setLimits(400, 1800, 20)
          .setValue(this.plugin.settings.width)
          .setDynamicTooltip()
          .onChange(async (v) => {
            this.plugin.settings.width = v;
            await this.plugin.saveSettings();
          })
      );
  }
}

class HeaderTreeModal extends Modal {
  constructor(app, plugin, view) {
    super(app);
    this.plugin = plugin;
    this.view = view;
    this.file = view.file;
    this.query = "";
    this.expanded = new Set(); // heading index (flat) expanded
    this.rows = []; // visible rows
    this.sel = 0;
    this.previewOn = plugin.settings.preview;
    this.previewComp = new Component();
    this.renderToken = 0;
    this.previewTimer = null;
  }

  onOpen() {
    const { contentEl, modalEl, scope } = this;
    modalEl.addClass("htm-modal");
    this.applyWidth();
    this.setupResize();
    contentEl.empty();

    const cache = this.app.metadataCache.getFileCache(this.file);
    this.flat = (cache?.headings ?? []).map((h, i) => ({
      i,
      text: h.heading,
      level: h.level,
      line: h.position.start.line,
      children: [],
      parent: null,
    }));
    // build tree
    const stack = [];
    this.roots = [];
    for (const n of this.flat) {
      while (stack.length && stack[stack.length - 1].level >= n.level) stack.pop();
      if (stack.length) {
        n.parent = stack[stack.length - 1];
        n.parent.children.push(n);
      } else this.roots.push(n);
      stack.push(n);
    }
    // section end line (next heading of same or higher level)
    for (let k = 0; k < this.flat.length; k++) {
      const n = this.flat[k];
      n.endLine = null;
      for (let j = k + 1; j < this.flat.length; j++) {
        if (this.flat[j].level <= n.level) {
          n.endLine = this.flat[j].line;
          break;
        }
      }
    }

    this.inputEl = contentEl.createEl("input", {
      type: "text",
      cls: "htm-input",
      attr: { placeholder: "ヘッダーを絞り込み..." },
    });
    const body = contentEl.createDiv({ cls: "htm-body" });
    this.treeEl = body.createDiv({ cls: "htm-tree" });
    this.splitterEl = body.createDiv({ cls: "htm-splitter" });
    this.previewEl = body.createDiv({ cls: "htm-preview markdown-rendered" });
    this.applyPreviewWidth();
    this.setupSplitter();
    contentEl.createDiv({
      cls: "htm-hint",
      text: "↑↓ 移動 / → 展開 / ← 折りたたみ / End 全展開 / Home 全閉じ / 左右端ドラッグで幅変更 / 中央の境界ドラッグでプレビュー幅変更 / Enter ジャンプ / Ctrl+, プレビュー切替",
    });

    this.previewComp.load();
    this.applyPreviewClass();

    this.inputEl.addEventListener("input", () => {
      this.query = this.inputEl.value.trim();
      this.sel = 0;
      this.refresh();
    });

    scope.register([], "ArrowDown", (e) => (this.move(1), false));
    scope.register([], "ArrowUp", (e) => (this.move(-1), false));
    scope.register([], "ArrowRight", (e) => this.onRight(e));
    scope.register([], "ArrowLeft", (e) => this.onLeft(e));
    scope.register([], "Enter", (e) => (e.isComposing ? true : (this.jump(), false)));
    scope.register(["Mod"], ",", () => (this.togglePreview(), false));
    // while a filter is typed, Home/End keep moving the text caret
    scope.register([], "End", () => (this.isFiltering() ? true : (this.setAllExpanded(true), false)));
    scope.register([], "Home", () => (this.isFiltering() ? true : (this.setAllExpanded(false), false)));

    this.refresh();
    // select the heading nearest to the cursor
    this.selectNearestToCursor();
    this.inputEl.focus();
  }

  onClose() {
    clearTimeout(this.previewTimer);
    this.previewComp.unload();
    this.contentEl.empty();
  }

  applyWidth() {
    const w = this.plugin.settings.width;
    this.modalEl.style.width = w + "px";
  }

  applyPreviewWidth() {
    this.previewEl.style.flex = "0 0 " + this.plugin.settings.previewWidth + "px";
  }

  // splitter between tree and preview: dragging left widens the preview
  setupSplitter() {
    const sp = this.splitterEl;
    sp.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      sp.setPointerCapture(e.pointerId);
      const startX = e.clientX;
      const startW = this.previewEl.getBoundingClientRect().width;
      const bodyW = this.previewEl.parentElement.getBoundingClientRect().width;
      const onMove = (ev) => {
        const w = Math.round(Math.min(bodyW - 150, Math.max(150, startW + (startX - ev.clientX))));
        this.plugin.settings.previewWidth = w;
        this.applyPreviewWidth();
      };
      const onUp = (ev) => {
        sp.releasePointerCapture(ev.pointerId);
        sp.removeEventListener("pointermove", onMove);
        sp.removeEventListener("pointerup", onUp);
        this.plugin.saveSettings();
      };
      sp.addEventListener("pointermove", onMove);
      sp.addEventListener("pointerup", onUp);
    });
  }

  // drag handles on both edges; the modal is centered, so width changes by 2x the pointer delta
  setupResize() {
    for (const side of ["left", "right"]) {
      const handle = this.modalEl.createDiv({ cls: "htm-resize-handle htm-resize-" + side });
      handle.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        const startX = e.clientX;
        const startW = this.modalEl.getBoundingClientRect().width;
        const maxW = window.innerWidth * 0.98;
        const onMove = (ev) => {
          const dx = side === "right" ? ev.clientX - startX : startX - ev.clientX;
          const w = Math.round(Math.min(maxW, Math.max(400, startW + dx * 2)));
          this.plugin.settings.width = w;
          this.applyWidth();
        };
        const onUp = (ev) => {
          handle.releasePointerCapture(ev.pointerId);
          handle.removeEventListener("pointermove", onMove);
          handle.removeEventListener("pointerup", onUp);
          this.plugin.saveSettings();
        };
        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", onUp);
      });
    }
  }

  setAllExpanded(on) {
    const cur = this.rows[this.sel]?.node;
    this.expanded.clear();
    if (on) this.flat.forEach((n) => n.children.length && this.expanded.add(n.i));
    this.rows = this.buildRows();
    // keep the selection on the same heading; fall back to its nearest visible ancestor
    let target = cur;
    while (target && !this.rows.some((r) => r.node === target)) target = target.parent;
    const idx = target ? this.rows.findIndex((r) => r.node === target) : 0;
    this.sel = Math.max(0, idx);
    this.render();
  }

  selectNearestToCursor() {
    if (!this.flat.length) return;
    let line = 0;
    try {
      line = this.view.editor.getCursor().line;
    } catch (_) {}
    let target = null;
    for (const n of this.flat) if (n.line <= line) target = n;
    if (!target) return;
    // expand ancestors so the target is visible
    for (let p = target.parent; p; p = p.parent) this.expanded.add(p.i);
    this.refresh();
    const idx = this.rows.findIndex((r) => r.node === target);
    if (idx >= 0) {
      this.sel = idx;
      this.render();
    }
  }

  // ---- model ----
  isFiltering() {
    return this.query.length > 0;
  }

  buildRows() {
    const rows = [];
    if (this.isFiltering()) {
      const terms = this.query.toLowerCase().split(/\s+/).filter(Boolean);
      const hit = (n) => {
        const t = n.text.toLowerCase();
        return terms.every((x) => t.includes(x));
      };
      const keep = new Set();
      for (const n of this.flat) {
        if (hit(n)) {
          keep.add(n);
          for (let p = n.parent; p; p = p.parent) keep.add(p);
        }
      }
      const walk = (n, depth) => {
        if (!keep.has(n)) return;
        rows.push({ node: n, depth, match: hit(n), terms });
        n.children.forEach((c) => walk(c, depth + 1));
      };
      this.roots.forEach((r) => walk(r, 0));
    } else {
      const walk = (n, depth) => {
        rows.push({ node: n, depth, match: true, terms: [] });
        if (this.expanded.has(n.i)) n.children.forEach((c) => walk(c, depth + 1));
      };
      this.roots.forEach((r) => walk(r, 0));
    }
    return rows;
  }

  refresh() {
    this.rows = this.buildRows();
    if (this.sel >= this.rows.length) this.sel = Math.max(0, this.rows.length - 1);
    this.render();
  }

  // ---- rendering ----
  render() {
    const el = this.treeEl;
    el.empty();
    if (!this.rows.length) {
      el.createDiv({ cls: "htm-empty", text: this.flat.length ? "一致するヘッダーがありません" : "このノートにヘッダーがありません" });
      this.schedulePreview();
      return;
    }
    this.rows.forEach((row, idx) => {
      const n = row.node;
      const item = el.createDiv({ cls: "htm-item" });
      if (idx === this.sel) item.addClass("is-selected");
      if (this.isFiltering() && !row.match) item.addClass("is-context");
      item.style.paddingLeft = 6 + row.depth * 18 + "px";
      const caret = item.createSpan({ cls: "htm-caret" });
      if (n.children.length) {
        const open = this.isFiltering() || this.expanded.has(n.i);
        caret.setText(open ? "▾" : "▸");
      }
      item.createSpan({ cls: "htm-level", text: "H" + n.level });
      const text = item.createSpan({ cls: "htm-text" });
      this.fillText(text, n.text, row.match ? row.terms : []);
      item.addEventListener("click", () => {
        this.sel = idx;
        this.jump();
      });
      item.addEventListener("mousemove", () => {
        if (this.sel !== idx) {
          this.sel = idx;
          el.querySelectorAll(".htm-item.is-selected").forEach((e) => e.removeClass("is-selected"));
          item.addClass("is-selected");
          this.schedulePreview();
        }
      });
    });
    const selEl = el.children[this.sel];
    if (selEl) selEl.scrollIntoView({ block: "nearest" });
    this.schedulePreview();
  }

  fillText(parent, text, terms) {
    if (!terms.length) return parent.setText(text);
    const lower = text.toLowerCase();
    const marks = [];
    for (const t of terms) {
      let p = 0;
      while ((p = lower.indexOf(t, p)) >= 0) {
        marks.push([p, p + t.length]);
        p += t.length;
      }
    }
    marks.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const m of marks) {
      const last = merged[merged.length - 1];
      if (last && m[0] <= last[1]) last[1] = Math.max(last[1], m[1]);
      else merged.push([...m]);
    }
    let pos = 0;
    for (const [s, e] of merged) {
      if (s > pos) parent.appendText(text.slice(pos, s));
      parent.createEl("mark", { text: text.slice(s, e) });
      pos = e;
    }
    if (pos < text.length) parent.appendText(text.slice(pos));
  }

  // ---- navigation ----
  move(d) {
    if (!this.rows.length) return;
    this.sel = (this.sel + d + this.rows.length) % this.rows.length;
    this.render();
  }

  onRight(e) {
    // while typing a query, let arrows edit the text
    if (this.isFiltering()) return true;
    const row = this.rows[this.sel];
    if (!row) return false;
    const n = row.node;
    if (n.children.length) {
      if (!this.expanded.has(n.i)) {
        this.expanded.add(n.i);
        this.refresh();
      } else {
        // already open: move to first child
        this.sel = Math.min(this.sel + 1, this.rows.length - 1);
        this.render();
      }
    }
    return false;
  }

  onLeft(e) {
    if (this.isFiltering()) return true;
    const row = this.rows[this.sel];
    if (!row) return false;
    const n = row.node;
    if (n.children.length && this.expanded.has(n.i)) {
      this.expanded.delete(n.i);
      this.refresh();
    } else if (n.parent) {
      const idx = this.rows.findIndex((r) => r.node === n.parent);
      if (idx >= 0) {
        this.sel = idx;
        this.render();
      }
    }
    return false;
  }

  jump() {
    const row = this.rows[this.sel];
    if (!row) return;
    const line = row.node.line;
    const view = this.view;
    this.close();
    // run after the modal has released focus
    setTimeout(() => {
      this.app.workspace.setActiveLeaf(view.leaf, { focus: true });
      if (view.getMode && view.getMode() === "preview") {
        view.currentMode.applyScroll(line);
      } else {
        const editor = view.editor;
        editor.setCursor({ line, ch: 0 });
        editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
        editor.focus();
      }
    }, 0);
  }

  // ---- preview ----
  applyPreviewClass() {
    this.modalEl.toggleClass("htm-no-preview", !this.previewOn);
  }

  togglePreview() {
    this.previewOn = !this.previewOn;
    this.plugin.settings.preview = this.previewOn;
    this.plugin.saveSettings();
    this.applyPreviewClass();
    new Notice("ヘッダープレビュー: " + (this.previewOn ? "ON" : "OFF"), 1500);
    this.schedulePreview();
  }

  schedulePreview() {
    clearTimeout(this.previewTimer);
    if (!this.previewOn) return;
    this.previewTimer = setTimeout(() => this.renderPreview(), 80);
  }

  async renderPreview() {
    if (!this.previewOn) return;
    const token = ++this.renderToken;
    const row = this.rows[this.sel];
    if (!row) {
      this.previewEl.empty();
      return;
    }
    const n = row.node;
    const content = await this.app.vault.cachedRead(this.file);
    if (token !== this.renderToken) return;
    const lines = content.split("\n");
    const end = n.endLine ?? lines.length;
    const md = lines.slice(n.line, end).join("\n");
    const box = document.createElement("div");
    await MarkdownRenderer.render(this.app, md, box, this.file.path, this.previewComp);
    if (token !== this.renderToken) return;
    this.previewEl.empty();
    this.previewEl.appendChild(box);
    this.previewEl.scrollTop = 0;
  }
}

module.exports = class HeaderTreeModalPlugin extends Plugin {
  async onload() {
    const saved = (await this.loadData()) ?? {};
    this.settings = Object.assign({ preview: true, width: 900, previewWidth: 400 }, saved);
    this.addSettingTab(new HeaderTreeSettingTab(this.app, this));

    this.addCommand({
      id: "open-header-tree",
      name: "ヘッダーツリーを開く",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view || !view.file) return false;
        if (!checking) new HeaderTreeModal(this.app, this, view).open();
        return true;
      },
    });
  }

  saveSettings() {
    return this.saveData(this.settings);
  }
};
