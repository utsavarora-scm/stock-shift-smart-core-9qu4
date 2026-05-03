export interface CityCoord { lat: number; lng: number }

// Major Indian cities for the geographic network flow map.
// Keys are city names as they typically appear in warehouse/node names.
// Aliases (e.g. Bengaluru/Bangalore) point to the same coords.
const CITY_COORDS: Record<string, CityCoord> = {
  // Tier 1 metros
  'Mumbai':       { lat: 19.0760, lng: 72.8777 },
  'Delhi':        { lat: 28.6139, lng: 77.2090 },
  'New Delhi':    { lat: 28.6139, lng: 77.2090 },
  'Bangalore':    { lat: 12.9716, lng: 77.5946 },
  'Bengaluru':    { lat: 12.9716, lng: 77.5946 },
  'Chennai':      { lat: 13.0827, lng: 80.2707 },
  'Hyderabad':    { lat: 17.3850, lng: 78.4867 },
  'Kolkata':      { lat: 22.5726, lng: 88.3639 },
  // Tier 2 + NCR + metro-adjacent
  'Pune':         { lat: 18.5204, lng: 73.8567 },
  'Ahmedabad':    { lat: 23.0225, lng: 72.5714 },
  'Jaipur':       { lat: 26.9124, lng: 75.7873 },
  'Lucknow':      { lat: 26.8467, lng: 80.9462 },
  'Kanpur':       { lat: 26.4499, lng: 80.3319 },
  'Nagpur':       { lat: 21.1458, lng: 79.0882 },
  'Indore':       { lat: 22.7196, lng: 75.8577 },
  'Bhopal':       { lat: 23.2599, lng: 77.4126 },
  'Patna':        { lat: 25.5941, lng: 85.1376 },
  'Vadodara':     { lat: 22.3072, lng: 73.1812 },
  'Surat':        { lat: 21.1702, lng: 72.8311 },
  'Coimbatore':   { lat: 11.0168, lng: 76.9558 },
  'Mysore':       { lat: 12.2958, lng: 76.6394 },
  'Mysuru':       { lat: 12.2958, lng: 76.6394 },
  'Visakhapatnam':{ lat: 17.6868, lng: 83.2185 },
  'Noida':        { lat: 28.5355, lng: 77.3910 },
  'Greater Noida':{ lat: 28.4744, lng: 77.5040 },
  'Gurgaon':      { lat: 28.4595, lng: 77.0266 },
  'Gurugram':     { lat: 28.4595, lng: 77.0266 },
  'Ghaziabad':    { lat: 28.6692, lng: 77.4538 },
  'Faridabad':    { lat: 28.4089, lng: 77.3178 },
  'Navi Mumbai':  { lat: 19.0330, lng: 73.0297 },
  'Thane':        { lat: 19.2183, lng: 72.9781 },
  'Aurangabad':   { lat: 19.8762, lng: 75.3433 },
  'Nashik':       { lat: 19.9975, lng: 73.7898 },
  'Vijayawada':   { lat: 16.5062, lng: 80.6480 },
  'Madurai':      { lat:  9.9252, lng: 78.1198 },
  'Bhubaneswar':  { lat: 20.2961, lng: 85.8245 },
  'Guwahati':     { lat: 26.1445, lng: 91.7362 },
  'Chandigarh':   { lat: 30.7333, lng: 76.7794 },
  'Amritsar':     { lat: 31.6340, lng: 74.8723 },
  'Ludhiana':     { lat: 30.9010, lng: 75.8573 },
  'Kochi':        { lat:  9.9312, lng: 76.2673 },
  'Cochin':       { lat:  9.9312, lng: 76.2673 },
  'Trivandrum':   { lat:  8.5241, lng: 76.9366 },
  'Thiruvananthapuram': { lat: 8.5241, lng: 76.9366 },
  'Raipur':       { lat: 21.2514, lng: 81.6296 },
  'Ranchi':       { lat: 23.3441, lng: 85.3096 },
  'Dehradun':     { lat: 30.3165, lng: 78.0322 },
  'Jodhpur':      { lat: 26.2389, lng: 73.0243 },
  'Agra':         { lat: 27.1767, lng: 78.0081 },
  'Varanasi':     { lat: 25.3176, lng: 82.9739 },
  'Allahabad':    { lat: 25.4358, lng: 81.8463 },
  'Prayagraj':    { lat: 25.4358, lng: 81.8463 },
  'Meerut':       { lat: 28.9845, lng: 77.7064 },
  'Rajkot':       { lat: 22.3039, lng: 70.8022 },
  'Tiruchirappalli': { lat: 10.7905, lng: 78.7047 },
  'Trichy':       { lat: 10.7905, lng: 78.7047 },
  'Salem':        { lat: 11.6643, lng: 78.1460 },
  'Mangalore':    { lat: 12.9141, lng: 74.8560 },
  'Hubli':        { lat: 15.3647, lng: 75.1240 },
  'Belgaum':      { lat: 15.8497, lng: 74.4977 },
  'Siliguri':     { lat: 26.7271, lng: 88.3953 },
  'Howrah':       { lat: 22.5958, lng: 88.2636 },
}

const SORTED_KEYS = Object.keys(CITY_COORDS).sort((a, b) => b.length - a.length)

export function lookupCity(name: string): CityCoord | null {
  if (!name) return null
  const upper = name.toUpperCase()
  // Sort by length descending so "Navi Mumbai" matches before "Mumbai".
  for (const key of SORTED_KEYS) {
    if (upper.includes(key.toUpperCase())) return CITY_COORDS[key]
  }
  return null
}

// CSV-provided coords win when valid; otherwise fall back to a city-name lookup.
export function resolveCoords(
  name: string,
  providedLat?: string | number | null,
  providedLng?: string | number | null,
): CityCoord | null {
  const lat = typeof providedLat === 'number' ? providedLat : parseFloat(String(providedLat ?? ''))
  const lng = typeof providedLng === 'number' ? providedLng : parseFloat(String(providedLng ?? ''))
  if (isFinite(lat) && isFinite(lng) && !(lat === 0 && lng === 0) &&
      lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
    return { lat, lng }
  }
  return lookupCity(name)
}
