declare module 'jsdom' {
  export const JSDOM: new (html: string) => { window: { DOMParser: typeof DOMParser } }
}
