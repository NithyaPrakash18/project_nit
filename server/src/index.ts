import { createApp, ensureSeeded } from './app.js';

const port = Number(process.env.PORT || 4000);

ensureSeeded();
const app = createApp();

app.listen(port, () => {
  console.log(`Cauvery Crunch Order-to-Audit server running on http://localhost:${port}`);
});
