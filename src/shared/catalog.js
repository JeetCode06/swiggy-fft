// What people can ask for: cuisines, moods and dishes. Pure data plus matching helpers, shared by the
// server, the solver and the browser. Cuisine names follow the labels Swiggy Dineout puts on restaurants
// ("North Indian", "Biryani", "Arabian", "Fast Food", ...), so a choice can be checked against a real
// restaurant's cuisines.
import { norm } from './model.js';

// Most-picked first; the picker shows these before anyone searches.
export const CUISINES = [
  'North Indian', 'South Indian', 'Chinese', 'Biryani', 'Kerala', 'Arabian', 'Fast Food', 'Cafe', 'Italian', 'Desserts',
  'Mughlai', 'Pizzas', 'Burgers', 'Street Food', 'Beverages', 'Continental', 'Seafood', 'Bakery', 'Tandoor', 'Kebabs',
  'Shawarma', 'Momos', 'Rolls & Wraps', 'Sandwich', 'Pasta', 'Ice Cream', 'Juices', 'Waffle', 'Salads', 'Healthy Food',
  'Snacks', 'Chaat', 'Thali', 'Asian', 'Thai', 'Japanese', 'Sushi', 'Korean', 'Tibetan', 'Nepalese', 'Burmese',
  'Mexican', 'American', 'European', 'Mediterranean', 'Lebanese', 'Turkish', 'Grill', 'BBQ', 'Punjabi', 'Hyderabadi',
  'Chettinad', 'Andhra', 'Udupi', 'Mangalorean', 'Goan', 'Bengali', 'Gujarati', 'Rajasthani', 'Maharashtrian',
  'Kashmiri', 'Awadhi', 'Bihari', 'Odia', 'Assamese', 'Naga', 'Sindhi', 'Mandi', 'Sweets', 'Tea', 'Coffee',
  'Breakfast', 'Home Food', 'Vegan', 'Keto',
];

// A broader choice is satisfied by a narrower restaurant label: wanting "South Indian" is happy at a
// "Kerala" place, but wanting "Kerala" is not happy at any South Indian place.
const PARENT = {
  kerala: ['south indian'], chettinad: ['south indian'], andhra: ['south indian'], udupi: ['south indian'], mangalorean: ['south indian'], hyderabadi: ['south indian', 'biryani'],
  punjabi: ['north indian'], mughlai: ['north indian'], awadhi: ['north indian', 'mughlai'], kashmiri: ['north indian'], rajasthani: ['north indian'], tandoor: ['north indian'], bihari: ['north indian'],
  thai: ['asian'], japanese: ['asian'], korean: ['asian'], chinese: ['asian'], burmese: ['asian'], tibetan: ['asian'], nepalese: ['asian'], sushi: ['japanese', 'asian'], momos: ['tibetan', 'asian'],
  lebanese: ['arabian', 'mediterranean'], turkish: ['arabian', 'mediterranean'], mandi: ['arabian'], shawarma: ['arabian', 'street food'],
  pizzas: ['italian', 'fast food'], pasta: ['italian'], burgers: ['fast food', 'american'], sandwich: ['fast food', 'cafe'], 'rolls wraps': ['fast food', 'street food'], snacks: ['fast food'], chaat: ['street food'],
  'ice cream': ['desserts'], waffle: ['desserts'], sweets: ['desserts'], bakery: ['desserts'], juices: ['beverages'], tea: ['beverages', 'cafe'], coffee: ['beverages', 'cafe'],
  salads: ['healthy food'], vegan: ['healthy food'], keto: ['healthy food'], grill: ['bbq'], kebabs: ['tandoor', 'mughlai'],
};
// Different spellings of the same restaurant label.
const SAME = { 'middle eastern': 'arabian', 'indo chinese': 'chinese', 'pan asian': 'asian', 'oriental': 'asian', dessert: 'desserts', pizza: 'pizzas', burger: 'burgers', roll: 'rolls wraps', rolls: 'rolls wraps', wraps: 'rolls wraps', 'rolls and wraps': 'rolls wraps', kebab: 'kebabs', kabab: 'kebabs', juice: 'juices', shake: 'beverages', shakes: 'beverages', 'ice creams': 'ice cream', 'healthy': 'healthy food', salad: 'salads', sandwiches: 'sandwich', malabar: 'kerala', 'south indian food': 'south indian', tandoori: 'tandoor', barbecue: 'bbq', 'bar b q': 'bbq', cafes: 'cafe', 'fast foods': 'fast food', snack: 'snacks', waffles: 'waffle', momo: 'momos', 'street foods': 'street food', beverage: 'beverages', breakfasts: 'breakfast' };
const key = (c) => { const n = norm(c).replace(/ and /g, ' '); return SAME[n] || n; };

/** Does a restaurant labelled `venueCuisine` satisfy someone who chose `wanted`? */
export function cuisineMatches(wanted, venueCuisine) {
  const w = key(wanted), v = key(venueCuisine);
  if (!w || !v) return false;
  if (w === v) return true;
  const seen = new Set(), up = [v];
  while (up.length) { const x = up.pop(); for (const p of PARENT[x] || []) { if (p === w) return true; if (!seen.has(p)) { seen.add(p); up.push(p); } } }
  return false;
}

// Moods ("in the mood for"), each spotted in a dish's name (and menu section). Order = how the picker shows them.
export const MOOD_RULES = {
  spicy: /chill?i|schezwan|szechuan|pepper|\b65\b|kolhapuri|chettinad|peri ?peri|spicy|\bhot\b|vindaloo|andhra|laal maas|ghee roast|mirchi|jalape/i,
  cheesy: /chees|pizza|alfredo|quesadilla|nachos|mac ?n|lasagn|cheese|mozzarella|paneer cheese/i,
  creamy: /butter|cream|malai|korma|alfredo|makhani|makhan|stew|white sauce|carbonara|shahi|rabri|kheer/i,
  crispy: /fry|fried|crispy|crunchy|pakora|bhaji|\b65\b|fritter|tempura|nuggets|popcorn|wings|finger|chips|vada|samosa|cutlet|tikki/i,
  sweet: /sweet|halwa|jamun|payasam|kheer|brownie|cake|kunafa|rasmalai|rasgulla|jalebi|ladoo|laddu|mysore pak|barfi|pastry|donut|doughnut|pudding|cheesecake|tiramisu|falooda|sundae|waffle|pancake|crepe|ice cream|gelato|mousse|custard|shake|kulfi|sheera|kesari/i,
  filling: /biryani|thali|meals|combo|mandi|platter|bucket|family|feast|sadya|pulao|fried rice|noodles|burger|parotta|kothu|chole bhature|rice bowl/i,
  light: /soup|salad|idli|steamed|stew|appam|idiyappam|puttu|sprout|clear|broth|grilled veg|fruit bowl|curd rice|khichdi|poha|upma|dhokla/i,
  tangy: /tangy|lemon|lime|tamarind|imli|chaat|achari|achar|amritsari|sour|rasam|kokum|pani ?puri|golgappa|tomato|mango ginger/i,
  smoky: /tandoor|tikka|kebab|kabab|grill|bbq|barbecue|seekh|smoked|charcoal|alfaham|shawaya|sizzler|roast/i,
  chocolatey: /choco|chocolate|cocoa|brownie|nutella|mocha|ferrero|kitkat|oreo|truffle/i,
  fruity: /fruit|mango|strawberry|berry|pineapple|apple|orange|watermelon|banana|lychee|guava|passion|kiwi|pomegranate|chikoo|sapota/i,
  buttery: /butter|ghee|makhan|makhani|buttery/i,
  garlicky: /garlic|lahsuni|aglio|toum/i,
  meaty: /mutton|lamb|beef|chicken|pork|keema|kheema|ribs|steak|brain|liver|nalli|paya|bheja/i,
  seafood: /fish|prawn|shrimp|crab|squid|calamari|lobster|mussel|clam|pomfret|seer|karimeen|kingfish|mackerel|sardine|meen|chemmeen|koonthal/i,
  healthy: /salad|grilled|steamed|sprout|oats|quinoa|millet|ragi|multigrain|brown rice|whole wheat|protein|keto|low cal|boiled|fruit bowl|smoothie|green/i,
  'street food': /chaat|pani ?puri|golgappa|vada pav|pav bhaji|bhel|sev puri|dahi puri|momos|frankie|kathi|roll|samosa|kachori|aloo tikki|dabeli|egg puff|bajji|kothu/i,
  comfort: /khichdi|dal rice|dal chawal|curd rice|rajma|maggi|noodles|soup|kadhi|sambar rice|porridge|kanji|tomato rice|egg curry|aloo paratha|parotta|ghee rice/i,
  saucy: /gravy|curry|masala|makhani|korma|manchurian|chilli|in sauce|kadai|kadhai|do pyaza|handi|stew|roast|salan/i,
  sizzling: /sizzler|sizzling|hot plate|tawa/i,
  loaded: /loaded|overloaded|stuffed|double|triple|jumbo|monster|supreme|maxx|bucket/i,
  refreshing: /lime|lemonade|mojito|soda|cooler|iced|ice tea|cold coffee|frappe|juice|shake|smoothie|lassi|buttermilk|chaas|mocktail|sharbat|nannari|sulaimani|kulukki|falooda/i,
  'hot drink': /\btea\b|chai|coffee|latte|cappuccino|espresso|americano|hot chocolate|filter coffee|masala chai|sulaimani|kahwa|green tea/i,
  coconutty: /coconut|nadan|kerala|malabar|moilee|molee|stew|appam|avial|thoran|ishtu/i,
  eggy: /\begg|omelet|omelette|bhurji|anda|kalakki|scrambled|shakshuka/i,
  peppery: /pepper|kurumulaku|milagu|black pepper/i,
  'rice dish': /biryani|pulao|fried rice|rice bowl|mandi|ghee rice|curd rice|lemon rice|tomato rice|jeera rice|khichdi|kabsa|risotto/i,
  noodly: /noodle|hakka|chow ?mein|ramen|pasta|spaghetti|penne|maggi|udon|pad thai|laksa|thukpa/i,
  'bread & roti': /naan|roti|kulcha|paratha|parotta|chapati|phulka|bhature|appam|pav|bun|toast|garlic bread|focaccia|pita|kuboos|khubz/i,
};
export const CRAVINGS = Object.keys(MOOD_RULES);

/** Moods a dish fits, from its name and menu section. */
export function moodsFor(name, section = '') {
  const s = `${name} ${section}`;
  return CRAVINGS.filter((m) => MOOD_RULES[m].test(s));
}

// Dishes people type or pick, so nobody has to hope their dish is on today's list. Grouped loosely by kind.
export const DISHES = [
  // biryani and rice
  'Chicken Biryani', 'Mutton Biryani', 'Veg Biryani', 'Egg Biryani', 'Prawn Biryani', 'Fish Biryani', 'Beef Biryani', 'Hyderabadi Biryani', 'Malabar Biryani', 'Thalassery Biryani', 'Lucknowi Biryani', 'Kolkata Biryani', 'Ambur Biryani', 'Dindigul Biryani', 'Donne Biryani', 'Paneer Biryani', 'Mushroom Biryani', 'Chicken Dum Biryani', 'Ghee Rice', 'Jeera Rice', 'Veg Pulao', 'Kashmiri Pulao', 'Curd Rice', 'Lemon Rice', 'Tomato Rice', 'Sambar Rice', 'Khichdi', 'Chicken Fried Rice', 'Veg Fried Rice', 'Egg Fried Rice', 'Schezwan Fried Rice', 'Burnt Garlic Fried Rice', 'Chicken Mandi', 'Mutton Mandi', 'Alfaham Mandi', 'Kuzhimandhi', 'Chicken Kabsa',
  // north indian curries
  'Butter Chicken', 'Chicken Tikka Masala', 'Kadai Chicken', 'Chicken Curry', 'Chicken Korma', 'Chicken Chettinad', 'Chicken Do Pyaza', 'Chicken Handi', 'Mutton Rogan Josh', 'Mutton Curry', 'Mutton Korma', 'Laal Maas', 'Keema Matar', 'Paneer Butter Masala', 'Kadai Paneer', 'Shahi Paneer', 'Palak Paneer', 'Matar Paneer', 'Paneer Tikka Masala', 'Paneer Lababdar', 'Malai Kofta', 'Dal Makhani', 'Dal Tadka', 'Dal Fry', 'Chole', 'Rajma', 'Aloo Gobi', 'Aloo Matar', 'Bhindi Masala', 'Baingan Bharta', 'Mix Veg', 'Veg Kolhapuri', 'Mushroom Masala', 'Methi Malai Matar', 'Egg Curry', 'Kadhi Pakora', 'Navratan Korma', 'Sarson Ka Saag',
  // breads
  'Butter Naan', 'Garlic Naan', 'Cheese Naan', 'Plain Naan', 'Tandoori Roti', 'Butter Roti', 'Rumali Roti', 'Lachha Paratha', 'Aloo Paratha', 'Paneer Paratha', 'Gobi Paratha', 'Kulcha', 'Amritsari Kulcha', 'Chapati', 'Phulka', 'Bhature', 'Chole Bhature', 'Puri Bhaji', 'Kerala Parotta', 'Malabar Parotta', 'Wheat Parotta', 'Coin Parotta', 'Kothu Parotta', 'Pathiri', 'Kuboos',
  // tandoor and kebabs
  'Tandoori Chicken', 'Chicken Tikka', 'Malai Tikka', 'Reshmi Kebab', 'Seekh Kebab', 'Mutton Seekh Kebab', 'Galouti Kebab', 'Shami Kebab', 'Hariyali Tikka', 'Afghani Chicken', 'Chicken Angara', 'Tangdi Kebab', 'Fish Tikka', 'Tandoori Prawns', 'Paneer Tikka', 'Mushroom Tikka', 'Soya Chaap', 'Malai Chaap', 'Alfaham', 'Shawaya', 'Grilled Chicken', 'Peri Peri Chicken', 'BBQ Chicken',
  // south indian and kerala
  'Masala Dosa', 'Plain Dosa', 'Ghee Roast Dosa', 'Paper Dosa', 'Mysore Masala Dosa', 'Onion Dosa', 'Rava Dosa', 'Set Dosa', 'Neer Dosa', 'Egg Dosa', 'Cheese Dosa', 'Podi Dosa', 'Uttapam', 'Onion Uttapam', 'Idli', 'Ghee Podi Idli', 'Mini Idli Sambar', 'Medu Vada', 'Sambar Vada', 'Dahi Vada', 'Pongal', 'Upma', 'Rava Kesari', 'Appam', 'Appam with Stew', 'Idiyappam', 'Puttu', 'Puttu Kadala', 'Kerala Meals', 'Sadya', 'Avial', 'Thoran', 'Olan', 'Sambar', 'Rasam', 'Kerala Fish Curry', 'Fish Moilee', 'Karimeen Pollichathu', 'Fish Fry', 'Meen Pollichathu', 'Chemmeen Roast', 'Prawn Roast', 'Beef Fry', 'Beef Roast', 'Kerala Beef Curry', 'Chicken Ghee Roast', 'Chicken 65', 'Chicken Varutharachathu', 'Nadan Chicken Curry', 'Duck Roast', 'Egg Roast', 'Kappa', 'Kappa and Fish Curry', 'Pazham Pori', 'Unniyappam', 'Banana Chips', 'Andhra Meals', 'Gongura Mutton', 'Chettinad Chicken', 'Pepper Chicken', 'Mutton Sukka', 'Chicken Sukka', 'Bisi Bele Bath',
  // chinese and asian
  'Chicken Manchurian', 'Gobi Manchurian', 'Veg Manchurian', 'Chilli Chicken', 'Chilli Paneer', 'Chilli Gobi', 'Dragon Chicken', 'Chicken Lollipop', 'Honey Chilli Potato', 'Crispy Corn', 'Salt and Pepper Chicken', 'Hakka Noodles', 'Chicken Hakka Noodles', 'Schezwan Noodles', 'Chow Mein', 'Singapore Noodles', 'American Chopsuey', 'Manchow Soup', 'Hot and Sour Soup', 'Sweet Corn Soup', 'Lemon Coriander Soup', 'Veg Momos', 'Chicken Momos', 'Fried Momos', 'Tandoori Momos', 'Paneer Momos', 'Thukpa', 'Spring Rolls', 'Dim Sum', 'Pad Thai', 'Thai Green Curry', 'Thai Red Curry', 'Tom Yum Soup', 'Khao Suey', 'Ramen', 'Sushi', 'California Roll', 'Teriyaki Chicken', 'Korean Fried Chicken', 'Bibimbap', 'Kimchi Fried Rice', 'Laksa', 'Nasi Goreng',
  // arabian and middle eastern
  'Chicken Shawarma', 'Shawarma Roll', 'Shawarma Plate', 'Mexican Shawarma', 'Falafel', 'Falafel Wrap', 'Hummus', 'Hummus with Pita', 'Mutabal', 'Baba Ganoush', 'Fattoush', 'Tabbouleh', 'Shish Taouk', 'Kofta Kebab', 'Turkish Kebab', 'Doner Kebab', 'Kunafa', 'Baklava', 'Mandhi Rice', 'Majboos',
  // fast food, pizza, burgers
  'Margherita Pizza', 'Farmhouse Pizza', 'Pepperoni Pizza', 'Chicken Tikka Pizza', 'Paneer Tikka Pizza', 'BBQ Chicken Pizza', 'Veggie Supreme Pizza', 'Four Cheese Pizza', 'Garlic Bread', 'Cheese Garlic Bread', 'Stuffed Garlic Bread', 'Veg Burger', 'Chicken Burger', 'Cheese Burger', 'Zinger Burger', 'Crispy Chicken Burger', 'Paneer Burger', 'Double Patty Burger', 'French Fries', 'Peri Peri Fries', 'Cheese Fries', 'Loaded Fries', 'Potato Wedges', 'Chicken Nuggets', 'Chicken Wings', 'Fried Chicken', 'Chicken Popcorn', 'Chicken Strips', 'Onion Rings', 'Nachos', 'Loaded Nachos', 'Tacos', 'Burrito', 'Burrito Bowl', 'Quesadilla', 'Hot Dog', 'Club Sandwich', 'Chicken Club Sandwich', 'Veg Club Sandwich', 'Grilled Cheese Sandwich', 'Paneer Sandwich', 'Bombay Sandwich', 'Egg Sandwich', 'Chicken Wrap', 'Paneer Wrap', 'Kathi Roll', 'Chicken Roll', 'Egg Roll', 'Paneer Roll', 'Frankie',
  // italian and continental
  'Alfredo Pasta', 'Arrabbiata Pasta', 'Pink Sauce Pasta', 'Pesto Pasta', 'Aglio e Olio', 'Spaghetti Bolognese', 'Mac and Cheese', 'Lasagna', 'Penne Alfredo', 'Chicken Alfredo', 'Risotto', 'Mushroom Risotto', 'Fish and Chips', 'Grilled Fish', 'Chicken Steak', 'Beef Steak', 'Chicken Stroganoff', 'Shepherds Pie', 'Caesar Salad', 'Greek Salad', 'Chicken Salad', 'Garden Salad', 'Sizzler', 'Chicken Sizzler', 'Veg Sizzler', 'Cream of Mushroom Soup', 'Cream of Tomato Soup', 'Bruschetta',
  // street food and snacks
  'Pani Puri', 'Bhel Puri', 'Sev Puri', 'Dahi Puri', 'Papdi Chaat', 'Aloo Tikki Chaat', 'Samosa Chaat', 'Samosa', 'Kachori', 'Vada Pav', 'Pav Bhaji', 'Misal Pav', 'Dabeli', 'Pakora', 'Onion Pakoda', 'Paneer Pakora', 'Mirchi Bajji', 'Egg Puff', 'Chicken Puff', 'Veg Puff', 'Cutlet', 'Chicken Cutlet', 'Dhokla', 'Khandvi', 'Poha', 'Maggi', 'Cheese Maggi', 'Egg Bhurji', 'Masala Omelette', 'Bread Omelette', 'French Toast', 'Pancakes', 'Waffles', 'Sandwich',
  // regional
  'Litti Chokha', 'Dal Baati Churma', 'Gatte ki Sabzi', 'Thepla', 'Gujarati Thali', 'Rajasthani Thali', 'Punjabi Thali', 'Veg Thali', 'Non Veg Thali', 'Fish Thali', 'Kosha Mangsho', 'Shorshe Ilish', 'Chingri Malai Curry', 'Luchi', 'Kathi Kebab', 'Goan Fish Curry', 'Pork Vindaloo', 'Chicken Xacuti', 'Prawn Balchao', 'Rogan Josh', 'Yakhni Pulao', 'Nihari', 'Haleem', 'Paya', 'Nalli Nihari',
  // desserts
  'Gulab Jamun', 'Rasmalai', 'Rasgulla', 'Jalebi', 'Gajar Halwa', 'Moong Dal Halwa', 'Kheer', 'Payasam', 'Ada Pradhaman', 'Phirni', 'Kulfi', 'Falooda', 'Rabri', 'Shahi Tukda', 'Double Ka Meetha', 'Qubani ka Meetha', 'Mysore Pak', 'Kaju Katli', 'Besan Ladoo', 'Sandesh', 'Mishti Doi', 'Brownie', 'Sizzling Brownie', 'Chocolate Brownie', 'Brownie with Ice Cream', 'Chocolate Cake', 'Red Velvet Cake', 'Black Forest Cake', 'Cheesecake', 'Tiramisu', 'Chocolate Mousse', 'Ice Cream', 'Gelato', 'Sundae', 'Hot Chocolate Fudge', 'Death by Chocolate', 'Waffle with Ice Cream', 'Crepe', 'Donut', 'Pastry', 'Caramel Custard', 'Fruit Salad with Ice Cream', 'Pistachio Kunafa',
  // drinks
  'Masala Chai', 'Ginger Tea', 'Sulaimani', 'Filter Coffee', 'Cold Coffee', 'Cappuccino', 'Latte', 'Americano', 'Espresso', 'Hot Chocolate', 'Iced Tea', 'Lemon Iced Tea', 'Fresh Lime Soda', 'Fresh Lime Water', 'Lemonade', 'Mint Mojito', 'Virgin Mojito', 'Blue Lagoon', 'Mango Shake', 'Chocolate Shake', 'Oreo Shake', 'KitKat Shake', 'Strawberry Shake', 'Banana Shake', 'Avocado Shake', 'Sweet Lassi', 'Mango Lassi', 'Salted Lassi', 'Buttermilk', 'Masala Chaas', 'Fresh Orange Juice', 'Watermelon Juice', 'Pineapple Juice', 'Mango Juice', 'Sugarcane Juice', 'Kulukki Sarbath', 'Nannari Sarbath', 'Tender Coconut', 'Mineral Water', 'Soft Drink',
];

/** Dish-like cuisine labels that the free-text parser treats as dishes ("biryani" means the dish). */
export const DISHY_CUISINES = new Set(['biryani', 'pizzas', 'burgers', 'momos', 'shawarma', 'sandwich', 'pasta', 'ice cream', 'juices', 'waffle', 'kebabs', 'thali', 'rolls wraps', 'desserts', 'salads', 'sushi', 'chaat', 'snacks', 'tea', 'coffee', 'grill', 'bbq', 'seafood', 'mandi', 'sweets', 'breakfast', 'beverages', 'bakery', 'tandoor']);
export const cuisineKey = key;
