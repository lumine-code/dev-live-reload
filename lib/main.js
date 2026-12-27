module.exports = {
  activate() {
    if (!lumine.window.isDevMode() || lumine.window.isSpecMode()) return;

    const ensureWatching = () => {
      if (this.commandDisposable !== command) return;
      this.activatedDisposable?.dispose();
      return (this.uiWatcher ??= this.startWatching());
    };
    const command = lumine.commands.add("lumine-workspace", "dev-live-reload:reload-all", {
      description: "Reload every stylesheet and package in this window.",
      didDispatch: () => ensureWatching()?.reloadAll(),
    });
    this.commandDisposable = command;

    // The window hook also replays when this package is enabled after startup.
    // Older editors only announce the completion of package activation.
    if (lumine.window.getStartupPhase?.() != null) {
      this.activatedDisposable = lumine.hooks.on("core:window-idle", ensureWatching);
    } else if (lumine.packages.hasActivatedInitialPackages()) {
      ensureWatching();
    } else {
      this.activatedDisposable = lumine.packages.onDidActivateInitialPackages(ensureWatching);
    }
  },

  deactivate() {
    this.commandDisposable?.dispose();
    this.commandDisposable = null;
    this.activatedDisposable?.dispose();
    this.activatedDisposable = null;
    this.uiWatcher?.destroy();
    this.uiWatcher = null;
  },

  startWatching() {
    const UIWatcher = require("./ui-watcher");
    return new UIWatcher({ background: true });
  },
};
