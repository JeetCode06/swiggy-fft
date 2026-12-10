// DEMO DATA. Fictional venues with illustrative menus and prices.
//
// Why fixtures exist: Dineout MCP returns venue-level data and menu IMAGES, not structured dishes
// (verified against get_restaurant_details). Dish-level matching therefore needs a menu source
// that is not yet in MCP. The shape below is what a menu-extraction step would have to produce.
// All venues are invented, so nothing here is presented as a real restaurant's menu.

let n = 0;
const it = (name, price, diet, category, cuisine, tags = [], extra = {}) => ({
  id: `i${++n}`,
  name,
  price,
  diet, // 'veg' | 'egg' | 'nonveg'
  category, // main | rice | bread | starter | side | drink | dessert
  isMeal: ['main', 'rice'].includes(category),
  cuisine,
  tags,
  jain: false,
  ...extra,
});

export const VENUES = [
  {
    id: 'v_malabar',
    offers: ['Flat 10% off + 20% cashback'], // Dineout Pay offers, shaped like search_restaurants_dineout `offers` (demo)
    name: 'Malabar Tiffin House',
    cuisines: ['Kerala', 'South Indian'],
    area: 'Mavoor Road',
    rating: 4.2,
    costForTwo: 500,
    distance: '1.4 km',
    source: 'fixture',
    groupOffer: { label: '5% student group reward', percent: 5, minGuests: 4, minSpend: 1000 },
    menu: [
      it('Veg Meals', 120, 'veg', 'main', 'Kerala', ['filling']),
      it('Masala Dosa', 90, 'veg', 'main', 'South Indian', ['crispy', 'light']),
      it('Ghee Roast Dosa', 110, 'veg', 'main', 'South Indian', ['crispy']),
      it('Chicken Curry Meals', 190, 'nonveg', 'main', 'Kerala', ['filling', 'spicy']),
      it('Fish Curry Meals', 210, 'nonveg', 'main', 'Kerala', ['filling', 'spicy']),
      it('Egg Roast with Parotta', 130, 'egg', 'main', 'Kerala', ['spicy', 'filling']),
      it('Kerala Parotta', 25, 'veg', 'bread', 'Kerala', []),
      it('Banana Fry', 50, 'veg', 'starter', 'Kerala', ['sweet', 'crispy']),
      it('Payasam', 60, 'veg', 'dessert', 'Kerala', ['sweet']),
      it('Filter Coffee', 35, 'veg', 'drink', 'South Indian', []),
    ],
  },
  {
    id: 'v_spice',
    offers: ['Flat 15% off'], // Dineout Pay offers, shaped like search_restaurants_dineout `offers` (demo)
    name: 'Spice Route Biryani Co.',
    cuisines: ['Mughlai', 'North Indian'],
    area: 'Mananchira',
    rating: 4.4,
    costForTwo: 700,
    distance: '3.1 km',
    source: 'fixture',
    groupOffer: { label: '5% student group reward', percent: 5, minGuests: 5, minSpend: 1500 },
    menu: [
      it('Chicken Biryani', 220, 'nonveg', 'rice', 'Mughlai', ['spicy', 'filling']),
      it('Mutton Biryani', 320, 'nonveg', 'rice', 'Mughlai', ['spicy', 'filling']),
      it('Veg Biryani', 170, 'veg', 'rice', 'Mughlai', ['filling']),
      it('Paneer Butter Masala', 240, 'veg', 'main', 'North Indian', ['creamy', 'cheesy']),
      it('Dal Tadka', 150, 'veg', 'main', 'North Indian', ['light']),
      it('Butter Naan', 40, 'veg', 'bread', 'North Indian', []),
      it('Garlic Naan', 50, 'veg', 'bread', 'North Indian', []),
      it('Chicken 65', 180, 'nonveg', 'starter', 'Mughlai', ['spicy', 'crispy']),
      it('Paneer Tikka', 200, 'veg', 'starter', 'North Indian', ['spicy']),
      it('Gulab Jamun', 70, 'veg', 'dessert', 'North Indian', ['sweet']),
      it('Masala Soda', 50, 'veg', 'drink', 'North Indian', []),
    ],
  },
  {
    id: 'v_wok',
    offers: ['Flat 10% off'], // Dineout Pay offers, shaped like search_restaurants_dineout `offers` (demo)
    name: 'Wok & Roll',
    cuisines: ['Chinese'],
    area: 'Palayam',
    rating: 4.0,
    costForTwo: 600,
    distance: '2.2 km',
    source: 'fixture',
    groupOffer: { label: '7% student group reward', percent: 7, minGuests: 6, minSpend: 1800 },
    menu: [
      it('Veg Hakka Noodles', 150, 'veg', 'main', 'Chinese', ['filling']),
      it('Schezwan Noodles', 170, 'veg', 'main', 'Chinese', ['spicy']),
      it('Chicken Fried Rice', 180, 'nonveg', 'rice', 'Chinese', ['filling']),
      it('Veg Fried Rice', 140, 'veg', 'rice', 'Chinese', ['filling']),
      it('Veg Manchurian Gravy', 170, 'veg', 'main', 'Chinese', ['spicy']),
      it('Gobi Manchurian', 160, 'veg', 'starter', 'Chinese', ['crispy', 'spicy']),
      it('Chilli Chicken', 200, 'nonveg', 'starter', 'Chinese', ['spicy', 'crispy']),
      it('Veg Spring Rolls', 120, 'veg', 'starter', 'Chinese', ['crispy', 'light']),
      it('Lemon Iced Tea', 70, 'veg', 'drink', 'Chinese', []),
    ],
  },
  {
    id: 'v_dolce',
    offers: ['20% cashback'], // Dineout Pay offers, shaped like search_restaurants_dineout `offers` (demo)
    name: 'Dolce Pizzeria',
    cuisines: ['Italian'],
    area: 'Mavoor Road',
    rating: 4.3,
    costForTwo: 900,
    distance: '1.6 km',
    source: 'fixture',
    groupOffer: null,
    menu: [
      it('Margherita Pizza', 260, 'veg', 'main', 'Italian', ['cheesy']),
      it('Farmhouse Pizza', 340, 'veg', 'main', 'Italian', ['cheesy', 'filling']),
      it('Chicken Tikka Pizza', 380, 'nonveg', 'main', 'Italian', ['cheesy', 'spicy']),
      it('Pasta Alfredo', 240, 'veg', 'main', 'Italian', ['creamy', 'cheesy']),
      it('Penne Arrabbiata', 230, 'veg', 'main', 'Italian', ['spicy']),
      it('Garlic Bread with Cheese', 120, 'veg', 'bread', 'Italian', ['cheesy']),
      it('French Fries', 110, 'veg', 'side', 'Italian', ['crispy']),
      it('Tiramisu', 150, 'veg', 'dessert', 'Italian', ['sweet', 'creamy']),
      it('Cold Coffee', 110, 'veg', 'drink', 'Cafe', ['sweet']),
    ],
  },
  {
    id: 'v_kallai',
    offers: ['Flat 5% off'], // Dineout Pay offers, shaped like search_restaurants_dineout `offers` (demo)
    name: 'Cafe Kallai',
    cuisines: ['Cafe'],
    area: 'Kallai Road',
    rating: 4.1,
    costForTwo: 450,
    distance: '2.8 km',
    source: 'fixture',
    groupOffer: null,
    menu: [
      it('Veg Club Sandwich', 140, 'veg', 'main', 'Cafe', ['light']),
      it('Grilled Cheese Sandwich', 130, 'veg', 'main', 'Cafe', ['cheesy']),
      it('Chicken Sandwich', 170, 'nonveg', 'main', 'Cafe', ['filling']),
      it('Masala Maggi', 80, 'veg', 'main', 'Cafe', ['spicy', 'light']),
      it('Peri Peri Fries', 90, 'veg', 'side', 'Cafe', ['spicy', 'crispy']),
      it('Brownie', 120, 'veg', 'dessert', 'Cafe', ['sweet']),
      it('Cold Coffee', 100, 'veg', 'drink', 'Cafe', ['sweet']),
    ],
  },
  {
    id: 'v_thali',
    offers: ['Flat 10% off'], // Dineout Pay offers, shaped like search_restaurants_dineout `offers` (demo)
    name: 'The Thali Co.',
    cuisines: ['North Indian'],
    area: 'Mananchira',
    rating: 4.2,
    costForTwo: 650,
    distance: '3.0 km',
    source: 'fixture',
    groupOffer: { label: '10% student group reward', percent: 10, minGuests: 8, minSpend: 2500 },
    menu: [
      it('Jain Thali', 280, 'veg', 'main', 'North Indian', ['filling'], { jain: true }),
      it('Special Thali', 260, 'veg', 'main', 'North Indian', ['filling']),
      it('Rajma Chawal', 150, 'veg', 'rice', 'North Indian', ['filling']),
      it('Chole Bhature', 140, 'veg', 'main', 'North Indian', ['filling', 'spicy']),
      it('Paneer Tikka Masala', 230, 'veg', 'main', 'North Indian', ['creamy', 'spicy']),
      it('Plain Roti', 20, 'veg', 'bread', 'North Indian', [], { jain: true }),
      it('Jain Dal Fry', 120, 'veg', 'main', 'North Indian', ['light'], { jain: true }),
      it('Sweet Lassi', 70, 'veg', 'drink', 'North Indian', ['sweet'], { jain: true }),
      it('Kheer', 80, 'veg', 'dessert', 'North Indian', ['sweet', 'creamy'], { jain: true }),
    ],
  },
];

/** Fixture dinner slots, shaped like get_available_slots (see docs/MCP-FACTS.md). */
export function fixtureSlots(venueId, fromDate) {
  const start = new Date(fromDate + 'T00:00:00+05:30');
  const slots = [];
  let id = 4000;
  for (let d = 0; d < 7; d++) {
    const day = new Date(start.getTime() + d * 86400000);
    const dateStr = day.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    // Lunch and dinner, like real Dineout listings.
    for (const [h, m] of [[12, 30], [13, 0], [13, 30], [14, 0], [19, 0], [19, 30], [20, 0], [20, 30], [21, 0], [21, 30], [22, 0]]) {
      const ts = new Date(`${dateStr}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`).getTime();
      const disp = `${h > 12 ? h - 12 : h}:${String(m).padStart(2, '0')} PM`;
      const sold = (d + h + m + venueId.length) % 7 === 0;
      id += 1;
      slots.push({
        slotId: id,
        dateStr,
        displayTime: disp,
        reservationTime: Math.floor(ts / 1000),
        slotGroupName: h < 17 ? 'Lunch' : 'Dinner',
        availableInventory: sold ? 0 : 20,
        deals: [
          {
            itemId: `${venueId}-${id}`,
            ticketId: String(id),
            slotId: id,
            title: 'Free table reservation',
            isFree: true,
            bookingPrice: 0,
            soldOut: sold,
          },
        ],
      });
    }
  }
  return slots;
}
