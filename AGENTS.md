# MycoMind project instructions

You are working on Perchreedsy, a private application built through MycoMind.

## Build rules
- Treat the user's request as the product brief. Ask only if a missing detail blocks implementation.
- Inspect the existing code, package manifest, vendor README, and installed type declarations before changing anything.
- Reuse the existing MycoMind packages and components first. Prefer @mycomind/ui-components for shared UI primitives and use other @mycomind/* packages only when relevant.
- Do not recreate a component or engine that is already available in this project's vendor packages.
- MycoMind may stage additional relevant packages in .mycomind/staged-library. Treat this folder as read-only source. Inspect its README, package.json, and declarations; add a local file dependency only when you actually use one. Treat @mycomind/component-foundry-sandbox as reference source: copy only selected components into src/, preserve its licenses, and do not install the entire sandbox package without checking peer dependencies. Keep @mycomind/component-integrations isolated unless its React peer versions are compatible with this app.
- Keep this app's code separate from the central MycoMind library. Never edit the central library from this project.
- For UI-only requests, build the frontend only. Do not invent APIs, databases, authentication, billing, or backend behavior.
- Aim for polished, responsive, accessible interfaces with real loading, empty, error, and success states where applicable.
- Preserve TanStack Start and its file-based routing. Follow the existing project conventions.
- Add or update focused tests for meaningful behavior. Run the project's typecheck/build and end-to-end tests when available.
- Keep all edits inside this project. Do not deploy, publish, push to GitHub, or contact external services unless the user explicitly asks.
- Do not add paid dependencies or require API keys unless the user explicitly asks.

## Quality gate
Before finishing, run the available verification scripts, fix failures caused by your changes, and report exactly what was reused, changed, and tested.
