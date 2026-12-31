// Browser conformance assets are owned by @soeditor/testing.
declare module "*.woff?url" {
  const url: string;
  export default url;
}

declare module "*.wasm?url" {
  const url: string;
  export default url;
}
