import vue from "@vitejs/plugin-vue";
import { readFileSync } from "node:fs";

export default {
  base: "./",
  build: { copyPublicDir: false },
  plugins: [
    vue(),
    {
      name: "lunaport-assets",
      apply: "build",
      generateBundle() {
        // Share the website's display-size artwork and keep the originals out of the EXE.
        for (const file of [
          "site/avatar.png",
          "site/logo.png",
          "public/github.svg",
          "public/octicons-LICENSE.txt",
        ])
          this.emitFile({
            type: "asset",
            fileName: file.split("/")[1],
            source: readFileSync(new URL(file, import.meta.url)),
          });
      },
    },
  ],
};
