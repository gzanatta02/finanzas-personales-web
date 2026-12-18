import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../",import.meta.url);
const dist = new URL("dist/",root);
let html = (await readFile(new URL("web/index.html",root),"utf8")).replace(/\r\n/g,"\n");
await mkdir(dist,{recursive:true});

if (!process.argv.includes("--demo")) {
  const supabaseUrl = httpsUrl("SUPABASE_URL");
  if (supabaseUrl.pathname !== "/") throw new Error("SUPABASE_URL debe ser la raíz del proyecto.");
  const publicUrl = httpsUrl("PUBLIC_APP_URL");
  if (!publicUrl.pathname.endsWith("/")) publicUrl.pathname += "/";
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!publishableKey || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)) {
    throw new Error("SUPABASE_PUBLISHABLE_KEY debe ser la clave publicable sb_publishable_ del proyecto.");
  }
  const config = {supabaseUrl:supabaseUrl.origin,publicUrl:publicUrl.href,publishableKey};
  const { build } = await import("esbuild");
  const portal = await build({
    entryPoints:["web/portal.js"],absWorkingDir:fileURLToPath(root),bundle:true,
    write:false,format:"esm",platform:"browser",target:"chrome119",legalComments:"inline",
    plugins:[{
      name:"runtime-config",
      setup(builder) {
        builder.onResolve({filter:/^\.\/runtime-config\.js$/},() => ({path:"config",namespace:"finance"}));
        builder.onLoad({filter:/^config$/,namespace:"finance"},() => ({
          contents:"export const config = " + JSON.stringify(config) + ";",loader:"js"
        }));
      }
    }]
  });
  await writeFile(new URL("portal.js",dist),portal.outputFiles[0].contents);
  const appScript = html.match(/<script>([\s\S]+)<\/script>/)[1];
  const hash = createHash("sha256").update(appScript).digest("base64");
  const policy = "default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; " +
    "script-src 'self' 'sha256-" + hash + "'; connect-src " + supabaseUrl.origin;
  html = html.replace('<meta charset="utf-8">','<meta charset="utf-8">\n' +
    '<meta http-equiv="Content-Security-Policy" content="' + policy + '">');
  html = html.replace('<body class="">','<body class="portal-locked">')
    .replace("</body>",'<script type="module" src="./portal.js"></script>\n</body>');
}
await writeFile(new URL("index.html",dist),html,"utf8");
console.log("Generado dist/index.html");

function httpsUrl(name) {
  const value = process.env[name]?.trim();
  const url = value ? new URL(value) : null;
  if (!url || url.protocol !== "https:" || url.username || url.password || url.hash || url.search ||
      !/^[A-Za-z0-9.-]+(?::[0-9]+)?$/.test(url.host)) {
    throw new Error(name + " debe ser una URL HTTPS sin usuario, consulta ni fragmento.");
  }
  return url;
}

