// Minimale Typen fuer upng-js (bringt keine eigenen mit). Wir nutzen nur
// encode() zum Erzeugen eines 16-Farben-4-Bit-Index-PNG (Hardware-Format der G2).
declare module 'upng-js' {
  /**
   * imgs: Frames als ArrayBuffer (je width*height*4 RGBA).
   * cnum: Anzahl Palettenfarben (16 -> 4-Bit-Index-PNG; 0 -> verlustfrei RGBA).
   */
  export function encode(
    imgs: ArrayBuffer[],
    width: number,
    height: number,
    cnum: number,
    dels?: number[],
  ): ArrayBuffer
  const _default: { encode: typeof encode }
  export default _default
}
