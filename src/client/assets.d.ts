/** Bun bündelt SVG-Importe als Asset und liefert deren URL. */
declare module "*.svg" {
  const url: string;
  export default url;
}
