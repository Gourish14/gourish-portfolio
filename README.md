# Gourish Bhagat — Angular Portfolio

A developer portfolio set in a 3D container yard, built with Angular and Three.js.

- `src/app/yard.ts`: the hero scene, where a crane drops containers on stacks that spell GOURISH
- `src/app/zone-map.component.*`: the draggable geofence demo
- `src/app/app.component.ts`: all the content (work, skills, certificates)

## Stack

- Angular 22
- TypeScript
- Three.js and cannon-es
- HTML5 / CSS3
- GitHub Actions
- GitHub Pages

## Development

```bash
npm install
npm start
```

Then open `http://localhost:4200`.

## Production build

```bash
npm run build
```

The production output is generated under `dist/gourish-portfolio/browser`.

## GitHub Pages

The repository includes `.github/workflows/deploy.yml`. Push the project to the `main` branch and the workflow will build and deploy the site.

Portfolio content is based on Gourish Bhagat's current professional resume.
