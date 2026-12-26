export function size(n: number) {
  const i = Math.min(
    4,
    Math.max(0, Math.floor(Math.log(n || 1) / Math.log(1024))),
  );
  return (
    (n / 1024 ** i).toFixed(i ? 1 : 0) +
    " " +
    ["B", "KiB", "MiB", "GiB", "TiB"][i]
  );
}
