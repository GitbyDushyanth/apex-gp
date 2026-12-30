# Apex GP

Feature 1 baseline: project setup and an empty Three.js 3D scene using HTML, JavaScript, Three.js, and Vite.

## Target Environment

- Browser: Google Chrome
- Hardware: Intel Core i5-8350U, 8 GB RAM, Intel UHD 620
- Frame rate target: 60 FPS (minimum 30 FPS)
- Rendering constraints: pixel ratio locked to `1`, real-time shadows enabled (`PCFSoftShadowMap`, `1024x1024` directional shadow map), no post-processing, no large textures

## Configuration

- Project npm cache: `D:\npm-cache` (configured in `.npmrc`)
- Ignored paths: `node_modules/`, `dist/`, `.env`, `.env.*` (except `.env.example`), `*.log`

## Commands (after dependency installation is approved)

On Windows PowerShell (where `npm.ps1` may be blocked by execution policy), use `npm.cmd`:

```powershell
npm.cmd install
npm.cmd run dev
npm.cmd run build
npm.cmd run preview
```
