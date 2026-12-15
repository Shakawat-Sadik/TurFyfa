export default function cloudinaryLoader({
  src,
  width,
  quality,
}: {
  src: string;
  width: number;
  quality?: number;
}) {
  const params = [
    "f_auto",
    "c_limit",
    `w_${width}`,
    `q_${quality ?? "auto"}`,
  ].join(",");
  // src is the image's public ID, e.g. "venues/turfs/sports-arena/cover"
  return `https://res.cloudinary.com/sadik-store/image/upload/${params}/${src}`;
}
