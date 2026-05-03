// Simplified outline of India for the network flow map background.
// Coordinates are [lat, lng] in degrees. Hand-crafted to approximate the
// recognizable silhouette without the weight of a full GeoJSON.
//
// The polygon traces the outer hull (Kashmir → west coast → Kanyakumari →
// east coast → Bengal → up around Bangladesh → northeast horn → northern
// border back to Kashmir). The Bangladesh "bite" is approximated; the
// Siliguri corridor is a thin gap in the polygon, which is fine visually.
export const INDIA_OUTLINE: [number, number][] = [
  // Northwest: Kashmir tip → western border
  [35.5, 77.0],
  [34.5, 73.9],
  [32.7, 74.4],
  [30.5, 73.9],
  [28.0, 70.5],
  [25.5, 69.6],
  [24.6, 68.5],
  // West coast: Kutch → Saurashtra → Mumbai → Goa → Kerala → Kanyakumari
  [23.7, 68.4],
  [22.8, 69.4],
  [22.0, 69.7],
  [21.0, 71.5],
  [20.7, 72.7],
  [19.0, 72.8],
  [16.7, 73.4],
  [15.0, 73.8],
  [13.0, 74.7],
  [10.5, 75.9],
  [8.4, 76.7],
  [8.08, 77.55], // Kanyakumari
  // East coast: Tamil Nadu → Andhra → Odisha → Bengal
  [9.3, 79.1],
  [10.5, 79.9],
  [11.8, 79.8],
  [13.1, 80.3], // Chennai coast
  [15.6, 80.5],
  [17.0, 82.3],
  [18.5, 84.1],
  [19.6, 85.5],
  [20.9, 86.9],
  [21.7, 87.6],
  [21.6, 88.3], // Sundarbans
  // Up the western flank of Bangladesh
  [22.8, 88.6],
  [24.5, 88.7],
  [25.7, 88.4],
  [26.4, 88.3], // Siliguri corridor (south end)
  // Jump across to the northeast horn (east of Bangladesh)
  [26.4, 89.8],
  [26.0, 91.4],
  [25.2, 91.7],
  [25.0, 92.4],
  [24.1, 92.5],
  [23.5, 93.1],
  [22.7, 93.4],
  [23.6, 93.9],
  [25.0, 94.6],
  [26.5, 95.4],
  [27.7, 96.4],
  [28.4, 97.4], // far east tip
  [29.0, 96.0],
  [28.2, 93.5],
  [27.7, 91.7], // Bhutan border
  [27.0, 89.0],
  [27.0, 88.2], // Sikkim
  // Northern border (Nepal then Himachal/Uttarakhand)
  [26.6, 87.0],
  [27.4, 85.0],
  [27.6, 83.5],
  [28.4, 81.2],
  [30.0, 80.2],
  [30.7, 78.7],
  [31.5, 78.4],
  [32.6, 78.5],
  [34.0, 78.6],
  [34.7, 78.0],
  [35.5, 77.0], // back to start
]

// India's overall bounding box — used so the projection is stable regardless
// of which subset of cities appears in the current run.
export const INDIA_BBOX = {
  minLat: 6.7,
  maxLat: 35.7,
  minLng: 68.0,
  maxLng: 97.4,
}
