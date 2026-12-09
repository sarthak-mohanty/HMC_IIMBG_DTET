// Shared hostel layout for the seed scripts. 20 rooms per floor, numbered the
// way admin/manage-hostels.html does it: G01–G20, 101–120, 201–220, …
// Boys live in TILAK / PATEL / AZAD, girls in ATRI.
export const ROOMS_PER_FLOOR = 20;
export const HOSTELS = [
  { id: 'h1', name: 'TILAK', code: 'TLK', floors: 5, gender: 'M' },
  { id: 'h2', name: 'PATEL', code: 'PTL', floors: 5, gender: 'M' },
  { id: 'h4', name: 'AZAD',  code: 'AZD', floors: 5, gender: 'M' },
  { id: 'h3', name: 'ATRI',  code: 'ATR', floors: 6, gender: 'F' },
].map(h => ({ ...h, rooms: h.floors * ROOMS_PER_FLOOR }));
export const hostelOf = id => HOSTELS.find(h => h.id === id);

export function roomsOf(hostel) {
  const out = [];
  for (let f = 0; f < hostel.floors; f++) {
    for (let i = 1; i <= ROOMS_PER_FLOOR; i++) out.push(`${f === 0 ? 'G' : f}${String(i).padStart(2, '0')}`);
  }
  return out;
}

// Fields the Manage Hostels page reads to draw the room grid.
export function hostelDoc(h, createdAt) {
  const floorRoomsConfig = {};
  for (let f = 0; f < h.floors; f++) floorRoomsConfig[f] = ROOMS_PER_FLOOR;
  return { name: h.name, code: h.code, rooms: h.rooms, floors: h.floors, floorRoomsConfig, createdAt };
}
