const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

describe("dev-live-reload retired package watcher", () => {
  let ui, earlierListener, directory;
  const packageName = "dev-live-reload-owned-style-fixture";

  beforeEach(async (t) => {
    await lumine.packages.activatePackage("dev-live-reload");
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "dev-live-reload-retired-"));
    await fs.mkdir(path.join(directory, "styles"));
    await fs.writeFile(
      path.join(directory, "styles", "main.css"),
      ".owned-fixture { color: red; }",
    );
    await fs.writeFile(
      path.join(directory, "package.json"),
      JSON.stringify({
        name: packageName,
        version: "1.0.0",
        engines: { lumine: "^1.0.0" },
      }),
    );
    earlierListener = lumine.packages.onDidActivatePackage((pack) => {
      if (pack.name === packageName) ui.destroy();
    });
    t.mock.method(
      lumine.themes,
      "getBaseStylesheetFilePaths",
      ((value) => () => {
        return value;
      })([]),
    );
    t.mock.method(
      lumine.themes,
      "getActiveThemes",
      ((value) => () => {
        return value;
      })([]),
    );
    t.mock.method(
      lumine.packages,
      "getActivePackages",
      ((value) => () => {
        return value;
      })([]),
    );
    const UIWatcher = require("../../lib/ui-watcher");
    ui = new UIWatcher();
    lumine.themes.getBaseStylesheetFilePaths.mock.restore();
    lumine.themes.getActiveThemes.mock.restore();
    lumine.packages.getActivePackages.mock.restore();
  });

  afterEach(async () => {
    earlierListener.dispose();
    ui.destroy();
    // Retire any leaked watcher on the original source before cleaning its real files.
    for (const watcher of [...ui.watchers]) watcher.destroy();
    if (lumine.packages.getLoadedPackage(packageName)) {
      await lumine.packages.deactivatePackage(packageName);
      await lumine.packages.unloadPackage(packageName);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    const target = path.resolve(directory);
    if (
      path.dirname(target) !== path.resolve(os.tmpdir()) ||
      !path.basename(target).startsWith("dev-live-reload-retired-")
    ) {
      throw new Error("Unsafe live reload fixture cleanup");
    }
    await fs.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("does not create native file watchers from a copied activation callback after retirement", async () => {
    const pack = await lumine.packages.activatePackage(directory);
    assert.equal(pack.getStylesheetPaths().length, 1);
    assert.equal(ui.destroyed, true);
    assert.ok(ui.watchers.length === 0);
    assert.ok(ui.watchedPackages.size === 0);
  });

  it("keeps a current native package watcher and releases its handles on retirement", async () => {
    earlierListener.dispose();
    await lumine.packages.activatePackage(directory);
    const watcher = ui.watchedPackages.get(packageName);
    assert.equal(watcher.entities.length, 2);
    await Promise.all(watcher.entities.map((entity) => entity.watcher.ready));
    assert.equal(watcher.destroyed, false);
    ui.destroy();
    assert.equal(watcher.destroyed, true);
    assert.ok(ui.watchers.length === 0);
    assert.ok(ui.watchedPackages.size === 0);
  });
});
