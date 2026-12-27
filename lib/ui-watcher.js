const { CompositeDisposable } = require("lumine");

const BaseThemeWatcher = require("./base-theme-watcher");
const PackageWatcher = require("./package-watcher");

module.exports = class UIWatcher {
  constructor({ background = false } = {}) {
    this.subscriptions = new CompositeDisposable();
    this.reloadAll = this.reloadAll.bind(this);
    this.watchers = [];
    this.destroyed = false;
    this.baseTheme = this.createWatcher(new BaseThemeWatcher());
    this.watchPackages(background);
  }

  watchPackages(background) {
    this.watchedThemes = new Map();
    this.watchedPackages = new Map();
    this.pendingPackages = new Set(lumine.packages.getActivePackages());
    this.watchForPackageChanges();
    for (const theme of lumine.themes.getActiveThemes()) {
      this.watchTheme(theme);
    }
    this.watchPendingPackages(background);
  }

  // Arming hundreds of native file watchers in one idle callback would still
  // block the next input. An explicit reload drains the remaining queue now.
  watchPendingPackages(background) {
    const until = performance.now() + 4;
    for (const pack of this.pendingPackages) {
      this.watchPackage(pack);
      if (background && this.pendingPackages.size && performance.now() >= until) {
        this.idleHandle = window.requestIdleCallback(
          () => {
            this.idleHandle = null;
            if (!this.destroyed) this.watchPendingPackages(true);
          },
          { timeout: 100 },
        );
        break;
      }
    }
  }

  cancelPendingWatch() {
    if (this.idleHandle != null) window.cancelIdleCallback(this.idleHandle);
    this.idleHandle = null;
  }

  watchForPackageChanges() {
    this.subscriptions.add(
      lumine.themes.onDidChangeActiveThemes(() => {
        if (this.destroyed) return;
        // We need to destroy all theme watchers as all theme packages are destroyed
        // when a theme changes.
        for (const theme of this.watchedThemes.values()) {
          theme.destroy();
        }

        this.watchedThemes.clear();

        // Rewatch everything!
        for (const theme of lumine.themes.getActiveThemes()) {
          this.watchTheme(theme);
        }
      }),
    );

    this.subscriptions.add(lumine.packages.onDidActivatePackage((pack) => this.watchPackage(pack)));

    this.subscriptions.add(
      lumine.packages.onDidDeactivatePackage((pack) => {
        if (this.destroyed) return;
        this.pendingPackages.delete(pack);
        // This only handles packages - onDidChangeActiveThemes handles themes
        const watcher = this.watchedPackages.get(pack.name);
        if (watcher) watcher.destroy();
        this.watchedPackages.delete(pack.name);
      }),
    );
  }

  watchTheme(theme) {
    this.watchPackageStyles(theme, "theme", this.watchedThemes);
  }

  watchPackage(pack) {
    this.pendingPackages.delete(pack);
    this.watchPackageStyles(pack, "lumine", this.watchedPackages);
  }

  watchPackageStyles(pack, type, watchers) {
    if (this.destroyed || pack.getType() !== type) return;
    const stylesheetPaths = pack.getLoadedStylesheetPaths?.() ?? pack.getStylesheetPaths();
    if (!stylesheetPaths.length) return;

    const watcher = this.createWatcher(new PackageWatcher(pack, stylesheetPaths));
    if (!this.destroyed) watchers.set(pack.name, watcher);
  }

  createWatcher(watcher) {
    if (this.destroyed) {
      watcher.destroy();
      return watcher;
    }
    watcher.onDidDestroy(() => {
      const index = this.watchers.indexOf(watcher);
      if (index >= 0) this.watchers.splice(index, 1);
    });
    this.watchers.push(watcher);
    return watcher;
  }

  reloadAll() {
    if (this.destroyed) return;
    this.cancelPendingWatch();
    this.watchPendingPackages(false);
    this.baseTheme.loadAllStylesheets();
    for (const watcher of this.watchedPackages.values()) {
      watcher.loadAllStylesheets();
    }

    for (const watcher of this.watchedThemes.values()) {
      watcher.loadAllStylesheets();
    }
    lumine.themes.loadUserStylesheet();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.cancelPendingWatch();
    this.pendingPackages.clear();
    const packages = [...this.watchedPackages.values()];
    const themes = [...this.watchedThemes.values()];
    this.watchedPackages.clear();
    this.watchedThemes.clear();
    this.subscriptions.dispose();
    this.baseTheme.destroy();
    for (const pack of packages) {
      pack.destroy();
    }
    for (const theme of themes) {
      theme.destroy();
    }
  }
};
