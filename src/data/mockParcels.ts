import { ParcelFeatureCollection } from "../types/parcel";

const mockParcels: ParcelFeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: {
        id: "parcel-a",
        planId: "Eilat/202",
        designation: "Hotels & Tourism",
        approvedRooms: 350,
        totalBuiltArea: 28500,
        sourcePdfUrl: "gs://mot-eilat-plans/eilat_202.pdf",
      },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [34.9500, 29.5580],
            [34.9515, 29.5580],
            [34.9515, 29.5570],
            [34.9500, 29.5570],
            [34.9500, 29.5580],
          ],
        ],
      },
    },
    {
      type: "Feature",
      properties: {
        id: "parcel-b",
        planId: "Eilat/203",
        designation: "Hotels & Tourism",
        approvedRooms: 200,
        totalBuiltArea: 15200,
        sourcePdfUrl: "gs://mot-eilat-plans/eilat_203.pdf",
      },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [34.9518, 29.5585],
            [34.9535, 29.5585],
            [34.9535, 29.5573],
            [34.9518, 29.5573],
            [34.9518, 29.5585],
          ],
        ],
      },
    },
    {
      type: "Feature",
      properties: {
        id: "parcel-c",
        planId: "Eilat/210",
        designation: "Mixed Use - Hotels",
        approvedRooms: 120,
        totalBuiltArea: 9800,
        sourcePdfUrl: "gs://mot-eilat-plans/eilat_210.pdf",
      },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [34.9490, 29.5565],
            [34.9508, 29.5565],
            [34.9508, 29.5555],
            [34.9490, 29.5555],
            [34.9490, 29.5565],
          ],
        ],
      },
    },
  ],
};

export default mockParcels;
