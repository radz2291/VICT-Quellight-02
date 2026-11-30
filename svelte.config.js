import nodeAdapter from '@sveltejs/adapter-node';
import vercelAdapter from '@sveltejs/adapter-vercel';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { readBuildTarget } from './config/build.mjs';

const target = readBuildTarget(process.env);

export default {
  preprocess: vitePreprocess(),
  kit: {
    ...(process.env.QUELLIGHT_IDENTITY_BUILD_SOURCE && { version: { name: process.env.QUELLIGHT_IDENTITY_BUILD_SOURCE } }),
    adapter: target === 'vercel'
      ? vercelAdapter({ runtime: 'nodejs22.x', regions: ['sin1'], maxDuration: 30 })
      : nodeAdapter({ out: 'build' }),
    csrf: { trustedOrigins: [] }
  }
};
