/** Pixel coordinates relative to the rendered SVG, which fills its container. */
export function backupTooltip(x: number, y: number, width: number, height: number) {
  const offsetX = 12, offsetY = 14;
  const tooltipWidth = 150, tooltipHeight = 52;
  const left = x + offsetX + tooltipWidth <= width
    ? x + offsetX : x - offsetX - tooltipWidth;
  const top = y >= offsetY + tooltipHeight ? y - offsetY - tooltipHeight : y + offsetY;
  return {
    left: Math.max(0, Math.min(width - tooltipWidth, left)),
    top: Math.max(0, Math.min(height - tooltipHeight, top)),
  };
}
