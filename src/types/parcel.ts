export interface ParcelProperties {
  id?: string;
  planId?: string;
  designation?: string;
  approvedRooms?: number;
  totalBuiltArea?: number;
  sourcePdfUrl?: string;

  // Real ArcGIS properties
  pl_number?: string;
  pl_name?: string;
  internet_short_status?: string;
  status_date?: string;
  last_update_date?: number;
  depositing_date?: number;
  open_date?: number;
  pl_landuse_string?: string;
  pl_area_dunam?: number;
  quantity_delta_120?: number;
  plan_county_name?: string;
  municipality_name?: string;
  jurstiction_area_name?: string;
  ja_concat?: string;
  plan_area_name?: string;
  district_name?: string;
  entity_subtype_desc?: string;
  pl_objectives?: string;
  initiator?: string;
  plan_type?: string;
  pl_url?: string;
  station_desc?: string;
  [key: string]: any; // Catch-all for other GIS properties
}

export interface ParcelFeatureCollection {
  type: "FeatureCollection";
  features: ParcelFeature[];
}

export interface ParcelFeature {
  type: "Feature";
  properties: ParcelProperties;
  geometry: {
    type: "Polygon" | "MultiPolygon";
    coordinates: number[][][] | number[][][][];
  };
}
