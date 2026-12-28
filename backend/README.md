# Rafiq backend

The backend also serves the repository's static PWA shell from its parent directory. Run `npm install`, copy `.env.example` to `.env`, and use `npm test`, `npm run check`, and `npm start`. `npm run test:live` exercises the public Wikipedia, Open-Meteo and Frankfurter APIs. It includes free public tools for time, Arabic Wikipedia search, Open-Meteo weather, unit conversion and Frankfurter currency conversion.

Production requires `RAFIQ_ACCESS_TOKEN`. AI calls require both `OPENAI_API_KEY` and the explicit `OPENAI_ENABLE=true` setting. GitHub and Render API keys stay on the server. Database integration requires a read-only PostgreSQL URL. GitHub workflow dispatch and Render deploy requests stay disabled unless their opt-in flags and resource allowlists are configured; each request also needs an explicit confirmation from the UI.

See the repository root README for the full setup and remaining limits.
