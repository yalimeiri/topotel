const TILE_SIZE_DEG = 0.01; // ~1.1 km at equator

function key(x: number, y: number): string {
  return `${x},${y}`;
}

export class BoundsCache {
  private tiles = new Set<string>();

  /**
   * Returns padded viewport bounds if any tile within is uncached,
   * or null if every tile is already cached (no fetch needed).
   */
  getFetchBounds(
    minLng: number,
    minLat: number,
    maxLng: number,
    maxLat: number,
    padding = 0.5
  ): { minLng: number; minLat: number; maxLng: number; maxLat: number } | null {
    const lngPad = (maxLng - minLng) * padding;
    const latPad = (maxLat - minLat) * padding;

    const pMinLng = minLng - lngPad;
    const pMinLat = minLat - latPad;
    const pMaxLng = maxLng + lngPad;
    const pMaxLat = maxLat + latPad;

    const x0 = Math.floor(pMinLng / TILE_SIZE_DEG);
    const x1 = Math.floor(pMaxLng / TILE_SIZE_DEG);
    const y0 = Math.floor(pMinLat / TILE_SIZE_DEG);
    const y1 = Math.floor(pMaxLat / TILE_SIZE_DEG);

    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        if (!this.tiles.has(key(x, y))) {
          // At least one tile is uncached — fetch the full padded viewport
          // and mark everything in it as cached.
          this.markFetched(pMinLng, pMinLat, pMaxLng, pMaxLat);
          return { minLng: pMinLng, minLat: pMinLat, maxLng: pMaxLng, maxLat: pMaxLat };
        }
      }
    }

    return null;
  }

  markFetched(
    minLng: number,
    minLat: number,
    maxLng: number,
    maxLat: number
  ): void {
    const x0 = Math.floor(minLng / TILE_SIZE_DEG);
    const x1 = Math.floor(maxLng / TILE_SIZE_DEG);
    const y0 = Math.floor(minLat / TILE_SIZE_DEG);
    const y1 = Math.floor(maxLat / TILE_SIZE_DEG);

    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        this.tiles.add(key(x, y));
      }
    }
  }

  clear(): void {
    this.tiles.clear();
  }
}
