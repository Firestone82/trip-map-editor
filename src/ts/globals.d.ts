/** Font Awesome icons used in the sources: width, height and path. Made by scripts/build.ts. */
declare module "virtual:icons" {
  const icons: Record<string, [width: number, height: number, path: string]>;
  export default icons;
}

/** File System Access API: only in Chromium browsers, so not in the types of TypeScript. */
interface Window {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<FileSystemFileHandle>;
}
