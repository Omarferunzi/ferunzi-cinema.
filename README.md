# ferunzi-cinema.

Ferunzi Cinema is a mobile-first, offline-capable production workspace for Android browsers. It uses plain HTML, CSS and JavaScript with no build step, backend, accounts, analytics, paid APIs or remote runtime dependencies.

## Included foundation

- Create and manage feature-film and series project records. Feature films require a runtime of at least 40 minutes; series require episodes of at least 25 minutes and at least 6 episodes.
- Search the production slate; edit status and progress; delete projects.
- Import and catalogue local production assets in IndexedDB, including GLB/glTF, images, audio, video and documents. Asset bytes remain on this browser/device. The 3D view is an asset catalogue, not a model renderer or Unreal Editor.
- Export a versioned JSON backup including imported file bytes; restore it on this or another browser. Restore replaces current local workspace data only after confirmation. Backup/restore supports up to 250 MB of raw imported asset data; JSON encoding adds overhead. Keep backups outside the browser.
- PWA manifest and service worker for app-shell use offline after a successful online load. The app must be served from HTTPS or localhost for service workers and installation.
- Responsive phone and desktop UI; no external fonts or libraries.

## Run and install

Serve the repository directory from a local static web server or HTTPS static host. Open `index.html` directly for basic project UI, but `file://` does not allow PWA service-worker registration and may restrict IndexedDB behavior. On Android Chrome, open the HTTPS URL, load the application once while online, then use the browser menu to install/add it when offered. Offline operation covers the cached application shell and browser-local data, not a server.

## Local storage and backups

Project records are stored in this browser's localStorage. Asset metadata and file blobs are stored in IndexedDB. Browser cleanup, clearing site data, or uninstalling the browser can erase local work. Tap **Backup** to export a full JSON backup. Long-press **Backup** on touch devices or right-click on desktop to choose a backup file to restore. A restore replaces current local projects and assets after confirmation.

The `window.FerunziAssets` read-only interface exposes `list()` and `getFile(id)` for future locally bundled 3D tooling. The web application does not run Unreal Engine. A later Unreal workflow should exchange an explicit, versioned project/scene package rather than assume live browser-to-editor integration.

## Limitations

This is the offline foundation, not a full 3D production suite. It catalogues model assets but does not render them, provide an animation timeline, or render finished films. Browser and Android behavior must be tested on target devices; this repository change cannot simulate physical Android testing.

## Licensing

You are responsible for checking licences and usage rights for imported assets. If you choose an external static host, that provider's terms and limits apply.
