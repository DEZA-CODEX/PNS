import { readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";

const imageSets = [
  {
    directory: "hero-container-img",
    manifest: "heroContainerImages.generated.ts",
    exportName: "heroContainerImages",
    defaultExport: true,
  },
  {
    directory: "hero-bg",
    manifest: "heroBackgroundImages.generated.ts",
    exportName: "heroBackgroundImages",
    defaultExport: false,
  },
];

async function generateManifest({ directory, manifest, exportName, defaultExport }) {
  const imageDirectory = fileURLToPath(new URL(`../src/assets/${directory}/`, import.meta.url));
  const manifestPath = fileURLToPath(new URL(`../src/data/${manifest}`, import.meta.url));
  const imageFiles = (await readdir(imageDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.(?:avif|jpe?g|png|webp)$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();

  const imports = imageFiles.map(
    (filename, index) =>
      `import heroImage${index} from ${JSON.stringify(`@/assets/${directory}/${filename}`)};`,
  );
  const imageReferences = imageFiles.map((_, index) => `heroImage${index}`).join(", ");
  const imageNames = imageFiles
    .map((filename, index) => `  ${JSON.stringify(filename)}: heroImage${index},`)
    .join("\n");
  const manifestSource = [
    'import type { StaticImageData } from "next/image";',
    ...imports,
    "",
    `export const ${exportName}: StaticImageData[] = [${imageReferences}];`,
    `export const ${exportName}ByName: Record<string, StaticImageData> = {`,
    imageNames,
    "};",
    ...(defaultExport ? ["", `export default ${exportName};`] : []),
    "",
  ].join("\n");

  const prettierOptions = await resolveConfig(manifestPath);
  await writeFile(
    manifestPath,
    await format(manifestSource, { ...prettierOptions, parser: "typescript" }),
  );
}

await Promise.all(imageSets.map(generateManifest));
