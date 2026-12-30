export const MAX_SOURCE_IMAGE_BYTES = 8 * 1024 * 1024;

export function validSourceImageMetadata(
  organizationId: string,
  asset: { objectKey: string; bytes: number; mimeType: string },
) {
  return (
    asset.objectKey.startsWith(organizationId + "/") &&
    Number.isSafeInteger(asset.bytes) &&
    asset.bytes > 0 &&
    asset.bytes <= MAX_SOURCE_IMAGE_BYTES &&
    ["image/png", "image/jpeg", "image/webp"].includes(asset.mimeType)
  );
}
