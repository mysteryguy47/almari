/** A photo has no name of its own (Android hands back a random one), so it is named by when it was taken: "photo-20261223-154509". */
export function photoName(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `photo-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
