import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { build, transform } from 'esbuild'

// DSH 0.3.0-rc.4, @deepseek-ai/dsh-client-web/src/platform.ts
export const PLATFORM_MODULES = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client',
  '@deepseek-ai/cordis', 'zod', '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store', '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives', '@deepseek-ai/dsh-client-ui-dockkit',
]

export async function buildClient() {
  const stylesheet = (await Promise.all(['learnbranch', 'canvas', 'notes'].map(name =>
    readFile('src/client/styles/' + name + '.css', 'utf8')))).join('\n')
  const css = await transform(stylesheet, { loader: 'css', minify: true })
  const { outputFiles, metafile } = await build({
    entryPoints: ['src/client/index.ts'],
    bundle: true,
    platform: 'browser',
    target: 'es2022',
    format: 'cjs',
    external: PLATFORM_MODULES,
    write: false,
    metafile: true,
  })
  for (const name of ['cytoscape', 'react-markdown', 'remark-gfm']) {
    if (!Object.keys(metafile.inputs).some(path => path.includes(`node_modules/${name}/`))) {
      throw new Error(`Missing bundled ${name} implementation`)
    }
  }
  for (const input of Object.keys(metafile.inputs)) {
    if (PLATFORM_MODULES.some(id => input.includes(`node_modules/${id}/`))) {
      throw new Error(`Inlined DSH platform module: ${input}`)
    }
  }
  return `window.__ModuleLoader__.load({
  id: 'dsh-learnbranch',
  meta: () => ({
    stylesheets: {
      'learnbranch.css': { text: () => ${JSON.stringify(css.code)} },
    },
  }),
  factory(require) {
    const module = { exports: {} };
    const exports = module.exports;
${outputFiles[0].text}
    return module.exports;
  },
});
`
}

if (import.meta.main) {
  await mkdir('lib', { recursive: true })
  await writeFile('lib/client.js', await buildClient())
}
