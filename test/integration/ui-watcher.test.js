const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const fs = require("node:fs");
const { Disposable } = require("lumine");

const UIWatcher = require("../../lib/ui-watcher");

const wait = timeoutPromise;

// The active theme pair is derived from the mode and the light/dark pairs;
// set both so the active pair is the given list regardless of mode.
function setActiveThemes(names) {
  lumine.config.set("theme.light", names);
  lumine.config.set("theme.dark", names);
}

describe("UIWatcher", () => {
  let uiWatcher = null;
  let changes;
  const emitChange = (entity) => {
    changes.get(entity.watcher)?.([{ action: "updated", path: entity.getPath() }]);
  };

  beforeEach((testContext) => {
    changes = new Map();
    const watch = (filePath) => {
      const handle = {
        path: filePath,
        ready: Promise.resolve(),
        closed: Promise.resolve(),
        onDidChange(callback) {
          changes.set(handle, callback);
          return new Disposable(() => changes.delete(handle));
        },
        onDidInvalidate() {
          return new Disposable();
        },
        onDidError() {
          return new Disposable();
        },
        dispose() {
          changes.delete(handle);
        },
      };
      return handle;
    };
    testContext.mock.method(lumine.fileWatchClient, "watchFile", watch);
    testContext.mock.method(lumine.fileWatchClient, "watchDirectory", watch);
  });

  beforeEach(() => lumine.packages.packageDirPaths.push(path.join(__dirname, "../fixtures")));

  afterEach(() => uiWatcher && uiWatcher.destroy());

  describe("background setup", () => {
    let resume, deactivate, packs;

    beforeEach((t) => {
      let now = 0;
      t.mock.method(window.performance, "now", () => now);
      t.mock.method(window, "requestIdleCallback", (callback) => {
        resume = callback;
        return 42;
      });
      t.mock.method(window, "cancelIdleCallback", () => {});
      t.mock.method(lumine.themes, "getActiveThemes", () => []);
      t.mock.method(lumine.themes, "getBaseStylesheetFilePaths", () => []);
      t.mock.method(lumine.themes, "reloadBaseStylesheets", () => {});
      t.mock.method(lumine.themes, "loadUserStylesheet", () => {});
      t.mock.method(lumine.packages, "onDidDeactivatePackage", (callback) => {
        deactivate = callback;
        return new Disposable();
      });
      const directory = path.join(__dirname, "../fixtures/package-with-styles-folder/styles");
      packs = ["first", "second"].map((name) => ({
        name,
        getType: () => "lumine",
        getStylesheetsPath: () => directory,
        getLoadedStylesheetPaths: () => {
          now += 10;
          return [path.join(directory, "3.css")];
        },
        getStylesheetPaths: t.mock.fn(() => []),
        reloadStylesheets: t.mock.fn(),
      }));
      t.mock.method(lumine.packages, "getActivePackages", () => packs);
      uiWatcher = new UIWatcher({ background: true });
      assert.deepEqual([...uiWatcher.watchedPackages.keys()], ["first"]);
    });

    it("resumes automatically and scans nested files alongside loaded stylesheet paths", () => {
      resume();
      const watcher = uiWatcher.watchedPackages.get("second");
      assert.equal(packs[1].getStylesheetPaths.mock.callCount(), 0);
      assert.equal(watcher.entities.length, 4);
    });

    it("avoids attaching watchers to a package deactivated between batches", () => {
      deactivate(packs[1]);
      resume();
      assert.ok(!uiWatcher.watchedPackages.has("second"));
    });

    it("drains outstanding packages on manual reload", () => {
      uiWatcher.reloadAll();
      assert.equal(window.cancelIdleCallback.mock.callCount(), 1);
      for (const pack of packs) assert.equal(pack.reloadStylesheets.mock.callCount(), 1);
    });

    it("cancels the next batch on destruction", () => {
      uiWatcher.destroy();
      assert.equal(window.cancelIdleCallback.mock.callCount(), 1);
      resume();
      assert.equal(uiWatcher.watchers.length, 0);
    });
  });

  describe("when a base stylesheet file changes", () => {
    beforeEach(() => {
      uiWatcher = new UIWatcher();
    });

    it("reloads all the base styles", async (testContext) => {
      testContext.mock.method(lumine.themes, "reloadBaseStylesheets", () => {});

      const baseStylesheetPaths = lumine.themes.getBaseStylesheetFilePaths();
      assert.deepEqual(
        uiWatcher.baseTheme.entities.map((entity) => entity.getPath()),
        baseStylesheetPaths,
      );
      assert.equal(
        baseStylesheetPaths.every((filePath) => path.extname(filePath) === ".css"),
        true,
      );

      emitChange(uiWatcher.baseTheme.entities[0]);
      await conditionPromise(() => {
        return lumine.themes.reloadBaseStylesheets.mock.callCount() > 0;
      });
    });
  });

  it("watches all the style sheets in the theme's styles folder", async () => {
    const packagePath = path.join(__dirname, "../fixtures", "package-with-styles-folder");

    await lumine.packages.activatePackage(packagePath);
    uiWatcher = new UIWatcher();

    const lastWatcher = uiWatcher.watchers[uiWatcher.watchers.length - 1];

    assert.equal(lastWatcher.entities.length, 4);
    assert.equal(lastWatcher.entities[0].getPath(), path.join(packagePath, "styles"));
    assert.equal(lastWatcher.entities[1].getPath(), path.join(packagePath, "styles", "3.css"));
    assert.equal(
      lastWatcher.entities[2].getPath(),
      path.join(packagePath, "styles", "sub", "1.css"),
    );
    assert.equal(
      lastWatcher.entities[3].getPath(),
      path.join(packagePath, "styles", "sub", "2.css"),
    );
  });

  it("ignores a temporary file left in the styles folder by a stylesheet save", async (testContext) => {
    const packagePath = path.join(__dirname, "../fixtures", "package-with-styles-folder");
    const stylesPath = path.join(packagePath, "styles");
    const temporaryPath = path.join(stylesPath, "3.css.tmp.4242.deadbeef");

    await lumine.packages.activatePackage(packagePath);
    uiWatcher = new UIWatcher();

    const watcher = uiWatcher.watchedPackages.get("package-with-styles-folder");

    // Saving a stylesheet writes a temporary file next to it and renames it
    // away, so the scan can list an entry that no longer exists by the time it
    // is looked at. Nothing may be stat'ed for the entry to be discarded.
    const readdirSync = fs.readdirSync;
    testContext.mock.method(fs, "readdirSync", (directoryPath, options) => {
      const entries = readdirSync(directoryPath, options);
      if (directoryPath === stylesPath && options?.withFileTypes) {
        entries.push({
          name: path.basename(temporaryPath),
          parentPath: stylesPath,
          isDirectory: () => false,
        });
      }
      return entries;
    });

    assert.doesNotThrow(() => watcher.syncStylesheetWatchers());
    assert.ok(!watcher.entities.map((entity) => entity.getPath()).includes(temporaryPath));
  });

  it("starts watching a stylesheet added after activation", async (testContext) => {
    const packagePath = path.join(__dirname, "../fixtures", "package-with-styles-folder");
    const addedStylesheetPath = path.join(packagePath, "styles", "added.css");
    fs.rmSync(addedStylesheetPath, { force: true });

    try {
      await lumine.packages.activatePackage(packagePath);
      uiWatcher = new UIWatcher();

      const pack = lumine.packages.getActivePackage("package-with-styles-folder");
      const watcher = uiWatcher.watchedPackages.get("package-with-styles-folder");
      testContext.mock.method(pack, "reloadStylesheets", () => {});

      fs.writeFileSync(addedStylesheetPath, ".added {}\n");
      emitChange(watcher.entities[0]);

      await conditionPromise(() =>
        watcher.entities.some((entity) => entity.getPath() === addedStylesheetPath),
      );
      await conditionPromise(() => pack.reloadStylesheets.mock.callCount() > 0);

      pack.reloadStylesheets.mock.resetCalls();
      const addedStylesheet = watcher.entities.find(
        (entity) => entity.getPath() === addedStylesheetPath,
      );
      emitChange(addedStylesheet);
      await conditionPromise(() => pack.reloadStylesheets.mock.callCount() > 0);
    } finally {
      fs.rmSync(addedStylesheetPath, { force: true });
    }
  });

  describe("when a package stylesheet file changes", () => {
    beforeEach(async () => {
      await lumine.packages.activatePackage(
        path.join(__dirname, "../fixtures", "package-with-styles-manifest"),
      );
      uiWatcher = new UIWatcher();
    });

    it("reloads all package styles", async (testContext) => {
      const pack = lumine.packages.getActivePackages()[0];
      testContext.mock.method(pack, "reloadStylesheets", () => {});

      emitChange(uiWatcher.watchers[uiWatcher.watchers.length - 1].entities[1]);
      await conditionPromise(() => pack.reloadStylesheets.mock.callCount() > 0);

      assert.ok(pack.reloadStylesheets.mock.callCount() > 0);
    });

    it("coalesces rapid filesystem events into one reload", async (testContext) => {
      const pack = lumine.packages.getActivePackages()[0];
      testContext.mock.method(pack, "reloadStylesheets", () => {});

      const entity = uiWatcher.watchers[uiWatcher.watchers.length - 1].entities[1];
      emitChange(entity);
      emitChange(entity);
      emitChange(entity);

      await conditionPromise(() => pack.reloadStylesheets.mock.callCount() > 0);
      await wait(50);
      assert.equal(pack.reloadStylesheets.mock.callCount(), 1);
    });
  });

  describe("when a package does not have a stylesheet", () => {
    beforeEach(async () => {
      await lumine.packages.activatePackage("package-with-index");
      uiWatcher = new UIWatcher();
    });

    it("does not create a PackageWatcher", () => {
      assert.equal(uiWatcher.watchedPackages["package-with-index"], undefined);
    });
  });

  describe("when a theme variables file changes", () => {
    beforeEach(async () => {
      setActiveThemes(["theme-with-ui-variables", "theme-with-multiple-imported-files"]);

      await lumine.themes.activateThemes();
      uiWatcher = new UIWatcher();
    });

    afterEach(() => lumine.themes.deactivateThemes());

    // A theme's variables.css defines custom properties, which cascade at
    // runtime: re-attaching the theme that owns them restyles every consumer,
    // so nothing else has to be reloaded and nothing has to be recompiled.
    it("reloads only the theme that owns the file", async (testContext) => {
      const themes = lumine.themes.getActiveThemes();
      const changedTheme = themes.find((t) => t.name === "theme-with-multiple-imported-files");
      const otherTheme = themes.find((t) => t.name === "theme-with-ui-variables");
      testContext.mock.method(changedTheme, "reloadStylesheets", () => {});
      testContext.mock.method(otherTheme, "reloadStylesheets", () => {});
      testContext.mock.method(lumine.themes, "reloadBaseStylesheets", () => {});

      const varEntity = uiWatcher.watchedThemes
        .get("theme-with-multiple-imported-files")
        .entities.find((entity) => path.basename(entity.getPath()) === "variables.css");
      emitChange(varEntity);

      await conditionPromise(() => changedTheme.reloadStylesheets.mock.callCount() > 0);
      await wait(50);
      assert.equal(changedTheme.reloadStylesheets.mock.callCount(), 1);
      assert.equal(otherTheme.reloadStylesheets.mock.callCount(), 0);
      assert.equal(lumine.themes.reloadBaseStylesheets.mock.callCount(), 0);
    });
  });

  describe("when a non-theme package has a variables stylesheet", () => {
    beforeEach(async () => {
      await lumine.packages.activatePackage(
        path.join(__dirname, "../fixtures", "package-with-variables"),
      );
      uiWatcher = new UIWatcher();
    });

    it("reloads that package like any other stylesheet", async (testContext) => {
      const pack = lumine.packages.getActivePackage("package-with-variables");
      testContext.mock.method(pack, "reloadStylesheets", () => {});
      testContext.mock.method(lumine.themes, "reloadBaseStylesheets", () => {});

      const watcher = uiWatcher.watchedPackages.get("package-with-variables");
      const varEntity = watcher.entities.find(
        (entity) => path.basename(entity.getPath()) === "variables.css",
      );
      emitChange(varEntity);

      await conditionPromise(() => pack.reloadStylesheets.mock.callCount() > 0);
      assert.equal(lumine.themes.reloadBaseStylesheets.mock.callCount(), 0);
    });
  });

  describe("watcher lifecycle", () => {
    it("starts watching a package if it is activated after initial startup", async () => {
      uiWatcher = new UIWatcher();
      assert.equal(uiWatcher.watchedPackages.size, 0);

      await lumine.packages.activatePackage(
        path.join(__dirname, "../fixtures", "package-with-styles-folder"),
      );
      assert.notEqual(uiWatcher.watchedPackages.get("package-with-styles-folder"), undefined);
    });

    it("unwatches a package after it is deactivated", async (testContext) => {
      await lumine.packages.activatePackage(
        path.join(__dirname, "../fixtures", "package-with-styles-folder"),
      );
      uiWatcher = new UIWatcher();
      const watcher = uiWatcher.watchedPackages.get("package-with-styles-folder");
      assert.notEqual(watcher, undefined);

      const watcherDestructionSpy = testContext.mock.fn();
      watcher.onDidDestroy(watcherDestructionSpy);

      await lumine.packages.deactivatePackage("package-with-styles-folder");
      assert.equal(uiWatcher.watchedPackages.get("package-with-styles-folder"), undefined);
      assert.equal(uiWatcher.watchedPackages.size, 0);
      assert.ok(watcherDestructionSpy.mock.callCount() > 0);
    });

    it("does not watch activated packages after the UI watcher has been destroyed", async () => {
      uiWatcher = new UIWatcher();
      uiWatcher.destroy();

      await lumine.packages.activatePackage(
        path.join(__dirname, "../fixtures", "package-with-styles-folder"),
      );
      assert.equal(uiWatcher.watchedPackages.size, 0);
    });
  });

  describe("minimal theme packages", () => {
    let cssTheme = null;
    beforeEach(async () => {
      setActiveThemes(["theme-with-index-css", "theme-with-ui-variables"]);
      await lumine.themes.activateThemes();
      uiWatcher = new UIWatcher();
      cssTheme = lumine.themes
        .getActiveThemes()
        .find((theme) => theme.name === "theme-with-index-css");
      await wait(50);
    });

    afterEach(async () => {
      lumine.themes.deactivateThemes();
      await wait(50);
    });

    it("watches a theme whose only stylesheet sits at its root", async (testContext) => {
      testContext.mock.method(cssTheme, "reloadStylesheets", () => {});
      testContext.mock.method(lumine.themes, "reloadBaseStylesheets", () => {});

      const cssWatcher = uiWatcher.watchedThemes.get("theme-with-index-css");

      assert.deepEqual(
        cssWatcher.entities.map((entity) => path.basename(entity.getPath())),
        ["index.css"],
      );

      emitChange(cssWatcher.entities[0]);
      await conditionPromise(() => cssTheme.reloadStylesheets.mock.callCount() > 0);
      assert.equal(lumine.themes.reloadBaseStylesheets.mock.callCount(), 0);
    });
  });

  describe("theme packages", () => {
    let pack = null;
    beforeEach(async () => {
      setActiveThemes(["theme-with-syntax-variables", "theme-with-multiple-imported-files"]);

      await lumine.themes.activateThemes();
      uiWatcher = new UIWatcher();
      pack = lumine.themes.getActiveThemes()[0];
    });

    afterEach(() => lumine.themes.deactivateThemes());

    it("reloads the theme when anything within the theme changes", async (testContext) => {
      const themes = lumine.themes.getActiveThemes();
      const changedTheme = themes.find((t) => t.name === "theme-with-multiple-imported-files");
      const otherTheme = themes.find((t) => t.name === "theme-with-syntax-variables");
      testContext.mock.method(changedTheme, "reloadStylesheets", () => {});
      testContext.mock.method(otherTheme, "reloadStylesheets", () => {});
      testContext.mock.method(lumine.themes, "reloadBaseStylesheets", () => {});

      const watcher = uiWatcher.watchedThemes.get("theme-with-multiple-imported-files");

      // The styles directory, index.css, and the four stylesheets under it.
      assert.equal(watcher.entities.length, 6);

      emitChange(watcher.entities[2]);
      await conditionPromise(() => changedTheme.reloadStylesheets.mock.callCount() > 0);
      assert.equal(otherTheme.reloadStylesheets.mock.callCount(), 0);
      assert.equal(lumine.themes.reloadBaseStylesheets.mock.callCount(), 0);
    });

    it("unwatches when a theme is deactivated", async () => {
      setActiveThemes([]);
      await conditionPromise(() => !uiWatcher.watchedThemes["theme-with-multiple-imported-files"]);
    });

    it("watches a new theme when it is deactivated", async (testContext) => {
      setActiveThemes(["theme-with-syntax-variables", "theme-with-package-file"]);
      await conditionPromise(() => uiWatcher.watchedThemes.get("theme-with-package-file"));

      pack = lumine.themes.getActiveThemes()[0];
      testContext.mock.method(pack, "reloadStylesheets", () => {});

      assert.equal(pack.name, "theme-with-package-file");

      const watcher = uiWatcher.watchedThemes.get("theme-with-package-file");
      emitChange(watcher.entities[2]);
      await conditionPromise(() => pack.reloadStylesheets.mock.callCount() > 0);
    });
  });
});
