# PerchReedsy verification

`npm run build` compiles TypeScript and builds the Vite production bundle.

`npm test` starts the local Express API and Vite app, checks the API health and request validation routes, opens the app in Chromium, and verifies that the Perchance writing panel opens.

The smoke test does not consume Perchance generation requests by default. Set `PERCHANCE_LIVE_TEST=true` to additionally make one real text-generation request. Image generation requires the separate Python image worker and is not covered by this browser/API smoke test.

The GitHub Actions workflow runs these checks on pushes and pull requests to `main`.

Live integration checks also exercise real Perchance text generation and a real generated illustration using the local worker.

The live workflow uses the browser-verified Python client for both Perchance text and image generation.
