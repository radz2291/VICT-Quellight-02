import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { loadSelectedPersona, unpackSelectedPersona } from './src/lib/server/prompts/persona-source.mjs';

const personaDirectory = process.env.QUELLIGHT_PERSONA_DIR;
const privateBuildValue = process.env.QUELLIGHT_IDENTITY_BUILD_VALUE;
const persona = privateBuildValue ? unpackSelectedPersona(privateBuildValue)
  : personaDirectory ? loadSelectedPersona(personaDirectory).text : undefined;

export default defineConfig({
  plugins: [sveltekit()],
  define: { __QUELLIGHT_BUILD_PERSONA__: persona === undefined ? 'undefined' : JSON.stringify(persona) },
  // The indexed store stays external: at runtime it resolves its installed
  // @victframework/runtime siblings and reads its own provenance.json from
  // node_modules, and the deployment tracer must see it as a dependency.
  ssr: { noExternal: [/^@victframework\/(?!store-postgres)/] },
  optimizeDeps: { exclude: ['@victframework/ui-svelte', '@victframework/ui-ai-svelte'] }
});
