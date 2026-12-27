// Per-guest sample menus. Photo numbers identify Pexels images and strings identify Unsplash images.
type Meal = {
  name: string;
  priceBdt: number;
  minGuests: number;
  photo: number | string;
  description: string;
  dishes: [course: string, name: string, portion: string][];
};

type MenuGroup = {
  category: string;
  service: string;
  items: Meal[];
};

export const cateringMenus: MenuGroup[] = [
  {
    category: "Banquet",
    service: "Shared buffet trays with serving spoons and separate containers for chilled sides.",
    items: [
      {
        name: "Saffron Lamb Banquet",
        priceBdt: 1250,
        minGuests: 35,
        photo: 11161475,
        description:
          "Slow-braised lamb on saffron rice with crunchy kachumber and chilled borhani.",
        dishes: [
          ["Main", "Lamb shank", "200 g of tender lamb in its own jus"],
          ["Side", "Saffron rice", "250 g of basmati with caramelised onion"],
          ["Side", "Kachumber", "Cucumber, tomato and red onion with lime"],
          ["Drink", "Mint borhani", "200 ml of spiced yogurt drink"],
        ],
      },
      {
        name: "Arabian Chicken Mandi",
        priceBdt: 780,
        minGuests: 30,
        photo: 18698228,
        description: "Smoke-scented chicken and basmati with fresh tomato daqqus and soft dates.",
        dishes: [
          ["Main", "Chicken mandi", "One quarter chicken rubbed with baharat"],
          ["Side", "Mandi rice", "250 g of stock-cooked basmati"],
          ["Condiment", "Tomato daqqus", "Garlic and green chilli salsa"],
          ["Dessert", "Medjool dates", "Two dates per guest"],
        ],
      },
      {
        name: "Copper Pot Mutton",
        priceBdt: 940,
        minGuests: 40,
        photo: 28674566,
        description: "Bone-in mutton simmered with whole spices, served with ghee polao and firni.",
        dishes: [
          ["Main", "Mutton curry", "180 g with toasted coriander and ginger"],
          ["Side", "Ghee polao", "220 g of fragrant chinigura rice"],
          ["Side", "Cucumber raita", "Mint yogurt with grated cucumber"],
          ["Dessert", "Pistachio firni", "One chilled rice custard cup"],
        ],
      },
      {
        name: "Coconut Prawn Table",
        priceBdt: 985,
        minGuests: 25,
        photo: 10718120,
        description: "Prawns in a mild coconut gravy with steamed rice, soft flatbread and raita.",
        dishes: [
          ["Main", "Prawn curry", "Five prawns in coconut and turmeric gravy"],
          ["Side", "Steamed rice", "200 g of long-grain rice"],
          ["Side", "Soft roti", "One whole-wheat flatbread"],
          ["Side", "Mint raita", "Chilled yogurt with fresh mint"],
        ],
      },
      {
        name: "Shahi Chicken Dum",
        priceBdt: 695,
        minGuests: 40,
        photo: 16020573,
        description:
          "Layered chicken biryani with a crisp shami kebab and rose-scented milk pudding.",
        dishes: [
          ["Main", "Dum biryani", "350 g of rice with a bone-in chicken piece"],
          ["Starter", "Shami kebab", "One pan-seared beef and lentil patty"],
          ["Side", "Garden salad", "Cucumber, carrot and lime"],
          ["Dessert", "Rose firni", "100 ml of chilled milk pudding"],
        ],
      },
      {
        name: "Banana Leaf Seafood",
        priceBdt: 1100,
        minGuests: 25,
        photo: 10810652,
        description:
          "Crisp fried prawns and spiced fish curry share a banana leaf with rice and chutney.",
        dishes: [
          ["Main", "Golden prawns", "Four prawns with a light semolina crust"],
          ["Main", "Coastal fish curry", "One fish steak in tamarind gravy"],
          ["Side", "White rice", "220 g of steamed rice"],
          ["Condiment", "Coconut chutney", "Fresh coconut with mustard seeds"],
        ],
      },
      {
        name: "Caravan Beef Pilaf",
        priceBdt: 895,
        minGuests: 30,
        photo: 4439740,
        description:
          "Beef pilaf with sweet carrots and chickpeas, paired with warm broth and yogurt.",
        dishes: [
          ["Main", "Beef pilaf", "350 g of basmati with braised beef and carrot"],
          ["Starter", "Pepper broth", "150 ml of clear broth with coriander"],
          ["Side", "Garlic yogurt", "Strained yogurt with crushed garlic"],
          ["Dessert", "Apricot compote", "Poached apricots with cardamom"],
        ],
      },
      {
        name: "Dhaka Grand Buffet",
        priceBdt: 1180,
        minGuests: 50,
        photo: 32121761,
        description: "Chicken roast, beef rezala and aromatic polao followed by soft rasmalai.",
        dishes: [
          ["Main", "Chicken roast", "One quarter in a sweet onion glaze"],
          ["Main", "Beef rezala", "140 g in lightly spiced yogurt gravy"],
          ["Side", "Chinigura polao", "230 g with ghee and raisins"],
          ["Dessert", "Rasmalai", "Two chhana dumplings in chilled milk"],
        ],
      },
      {
        name: "Royal Mixed Grill Buffet",
        priceBdt: 1350,
        minGuests: 45,
        photo: 32689479,
        description:
          "A generous spread of lamb chops, chicken tikka and cumin rice with mint chutney.",
        dishes: [
          ["Main", "Lamb chops", "Two chops with black pepper and garlic"],
          ["Main", "Chicken tikka", "Three pieces marinated in spiced yogurt"],
          ["Side", "Cumin rice", "220 g of basmati with toasted cumin"],
          ["Condiment", "Mint chutney", "Mint, coriander and lime dip"],
        ],
      },
      {
        name: "Herb Rice & Prawn Malai",
        priceBdt: 1050,
        minGuests: 30,
        photo: 15059057,
        description:
          "Creamy prawn malai curry meets coriander rice and a bright green mango salad.",
        dishes: [
          ["Main", "Prawn malai", "Six prawns in silky coconut cream"],
          ["Side", "Herb rice", "220 g tossed with coriander and mint"],
          ["Side", "Mango salad", "Shredded green mango with chilli and lime"],
          ["Drink", "Lemon sherbet", "200 ml with a pinch of black salt"],
        ],
      },
    ],
  },
  {
    category: "Lunch",
    service: "Individual lunch boxes with cutlery. Sauces and cold sides are packed separately.",
    items: [
      {
        name: "Rainy Day Khichuri",
        priceBdt: 265,
        minGuests: 15,
        photo: 6363499,
        description:
          "Soft rice and roasted lentils with crisp papad, omelette and a spoon of achar.",
        dishes: [
          ["Main", "Moong khichuri", "320 g with toasted moong dal and ghee"],
          ["Side", "Masala omelette", "One egg with onion and green chilli"],
          ["Side", "Papad", "One crisp lentil wafer"],
          ["Condiment", "Mango achar", "Spiced green mango pickle"],
        ],
      },
      {
        name: "Dal Bhorta Lunch",
        priceBdt: 185,
        minGuests: 20,
        photo: 8996219,
        description: "Steamed rice with thick dal, mustard oil aloo bhorta and a cucumber salad.",
        dishes: [
          ["Main", "Masoor dal", "180 ml with a toasted garlic tempering"],
          ["Side", "White rice", "220 g of steamed rice"],
          ["Side", "Aloo bhorta", "Mashed potato with onion and mustard oil"],
          ["Side", "Cucumber salad", "Fresh slices with lime"],
        ],
      },
      {
        name: "Homestyle Egg Curry",
        priceBdt: 235,
        minGuests: 12,
        photo: 29145821,
        description: "Two eggs in onion gravy, served with warm rice, lentils and tangy pickle.",
        dishes: [
          ["Main", "Dim bhuna", "Two boiled eggs in thick masala"],
          ["Side", "Steamed rice", "220 g of miniket rice"],
          ["Side", "Thin dal", "120 ml with fried garlic"],
          ["Condiment", "Olive pickle", "Sweet and sour jolpai achar"],
        ],
      },
      {
        name: "Lime Chicken Jhol",
        priceBdt: 320,
        minGuests: 15,
        photo: 7353379,
        description: "A light chicken curry with potato, basmati rice, greens and a wedge of lime.",
        dishes: [
          ["Main", "Chicken jhol", "Two chicken pieces with potato and ginger"],
          ["Side", "Basmati rice", "230 g of steamed rice"],
          ["Side", "Seasonal greens", "Stir-fried with sliced garlic"],
          ["Condiment", "Fresh lime", "One wedge with green chilli"],
        ],
      },
      {
        name: "Mustard Fish Lunch",
        priceBdt: 385,
        minGuests: 12,
        photo: 17649370,
        description:
          "Mustard-marinated fish with turmeric rice, tomato chutney and fresh cucumber.",
        dishes: [
          ["Main", "Shorshe fish", "One 130 g steak with mustard and chilli"],
          ["Side", "Turmeric rice", "220 g with a hint of cumin"],
          ["Condiment", "Tomato chutney", "Sweet tomato relish with dried chilli"],
          ["Side", "Cucumber rounds", "Fresh cucumber with lemon"],
        ],
      },
      {
        name: "Prawn Wok Lunch",
        priceBdt: 435,
        minGuests: 10,
        photo: 29160634,
        description:
          "Wok-tossed prawn fried rice with vegetables, crunchy wontons and garlic sauce.",
        dishes: [
          ["Main", "Prawn fried rice", "320 g with egg, prawns and spring onion"],
          ["Starter", "Crispy wontons", "Two chicken-filled wontons"],
          ["Side", "Vegetable stir-fry", "Carrot, cabbage and peppers"],
          ["Condiment", "Chilli garlic sauce", "One dipping cup"],
        ],
      },
      {
        name: "Chilli Beef Rice Bowl",
        priceBdt: 450,
        minGuests: 12,
        photo: 26341190,
        description: "Sliced beef and green peppers in a dark soy glaze over fluffy rice.",
        dishes: [
          ["Main", "Chilli beef", "140 g of sliced beef with capsicum"],
          ["Side", "Garlic rice", "210 g with toasted garlic"],
          ["Side", "Quick pickles", "Carrot and cucumber in rice vinegar"],
          ["Drink", "Lime cooler", "200 ml of chilled lime drink"],
        ],
      },
      {
        name: "Tikka Lunch Plate",
        priceBdt: 365,
        minGuests: 15,
        photo: 37307214,
        description: "Grilled chicken with fragrant rice, fresh vegetables and a zesty yogurt dip.",
        dishes: [
          ["Main", "Chicken tikka", "Four grilled pieces with paprika and lime"],
          ["Side", "Spiced rice", "210 g with cumin and bay leaf"],
          ["Side", "Mixed salad", "Tomato and cucumber with onion"],
          ["Condiment", "Yogurt dip", "Mint yogurt with black pepper"],
        ],
      },
      {
        name: "Egg Biryani Express",
        priceBdt: 285,
        minGuests: 15,
        photo: 9609853,
        description:
          "Fragrant egg biryani with potato, cooling raita and a rich curry on the side.",
        dishes: [
          ["Main", "Egg biryani", "300 g of rice with two eggs and potato"],
          ["Side", "Curry gravy", "80 ml of onion and tomato salan"],
          ["Side", "Raita", "Yogurt with cucumber and cumin"],
          ["Dessert", "Jilapi", "One crisp syrup spiral"],
        ],
      },
      {
        name: "Crispy Fish & Dal",
        priceBdt: 355,
        minGuests: 12,
        photo: 10294656,
        description: "Pan-fried fish, hot rice and yellow dal with a squeeze of lemon.",
        dishes: [
          ["Main", "Fried fish", "One turmeric-coated fish steak"],
          ["Side", "Steamed rice", "220 g of long-grain rice"],
          ["Side", "Yellow dal", "150 ml of moong dal with garlic"],
          ["Side", "Lemon salad", "Onion, cucumber and a wedge of lemon"],
        ],
      },
    ],
  },
  {
    category: "Breakfast",
    service:
      "Breakfast portions are packed individually. Hot drinks travel in insulated flasks with cups.",
    items: [
      {
        name: "Aloo Paratha & Chai",
        priceBdt: 195,
        minGuests: 12,
        photo: 33428723,
        description:
          "Golden potato parathas with thick yogurt, mango pickle and a cup of milk tea.",
        dishes: [
          ["Main", "Aloo paratha", "Two flatbreads filled with spiced potato"],
          ["Side", "Plain doi", "80 g of thick yogurt"],
          ["Condiment", "Mango pickle", "Green mango with mustard oil"],
          ["Drink", "Milk tea", "180 ml with cardamom"],
        ],
      },
      {
        name: "Masala Omelette Toast",
        priceBdt: 210,
        minGuests: 10,
        photo: 29186451,
        description: "A fluffy herb omelette with buttered toast, grilled tomato and orange juice.",
        dishes: [
          ["Main", "Masala omelette", "Two eggs with onion and green chilli"],
          ["Side", "Buttered toast", "Two slices of brown bread"],
          ["Side", "Grilled tomato", "One tomato with cracked pepper"],
          ["Drink", "Orange juice", "180 ml served chilled"],
        ],
      },
      {
        name: "Berry Pancake Stack",
        priceBdt: 365,
        minGuests: 8,
        photo: 7937526,
        description:
          "Buttermilk pancakes with mixed berries, maple syrup and a smooth cold coffee.",
        dishes: [
          ["Main", "Mini pancakes", "Three fluffy buttermilk pancakes"],
          ["Fruit", "Mixed berries", "Blackberries and raspberries"],
          ["Condiment", "Maple syrup", "One 25 ml pour cup"],
          ["Drink", "Cold coffee", "200 ml of chilled milk coffee"],
        ],
      },
      {
        name: "Puri & Chola Sunrise",
        priceBdt: 175,
        minGuests: 20,
        photo: 36388454,
        description: "Puffed puris with spiced chickpeas, potato bhaji and a warming ginger tea.",
        dishes: [
          ["Main", "Puri", "Three freshly fried breads"],
          ["Side", "Chola", "120 g of chickpeas with roasted cumin"],
          ["Side", "Aloo bhaji", "Potato strips with turmeric and onion"],
          ["Drink", "Ginger tea", "180 ml of black tea with ginger"],
        ],
      },
      {
        name: "Orchard Granola Bowl",
        priceBdt: 295,
        minGuests: 10,
        photo: 8063448,
        description: "Toasted oats, berries and creamy yogurt with a drizzle of wildflower honey.",
        dishes: [
          ["Main", "Yogurt bowl", "180 g of thick plain yogurt"],
          ["Side", "Nut granola", "50 g of baked oats, almonds and seeds"],
          ["Fruit", "Fruit mix", "Banana, strawberries and blueberries"],
          ["Condiment", "Honey", "One 15 ml portion"],
        ],
      },
      {
        name: "Egg Croissant Breakfast",
        priceBdt: 345,
        minGuests: 10,
        photo: 13803804,
        description:
          "A flaky croissant filled with soft scrambled eggs, paired with fruit and coffee.",
        dishes: [
          ["Main", "Egg croissant", "One butter croissant with two scrambled eggs"],
          ["Side", "Potato wedges", "80 g with black pepper"],
          ["Fruit", "Seasonal fruit", "One mixed fruit cup"],
          ["Drink", "Filter coffee", "180 ml served with milk on the side"],
        ],
      },
      {
        name: "Shakshuka Brunch",
        priceBdt: 375,
        minGuests: 8,
        photo: 28581598,
        description: "Eggs poached in cumin-scented tomato sauce with flatbread and lemon salad.",
        dishes: [
          ["Main", "Shakshuka", "Two eggs in a tomato and pepper sauce"],
          ["Side", "Flatbread", "Two toasted pita halves"],
          ["Side", "Lemon salad", "Parsley, tomato and cucumber"],
          ["Drink", "Mint tea", "180 ml of fresh mint tea"],
        ],
      },
      {
        name: "Caramel Banana Toast",
        priceBdt: 285,
        minGuests: 10,
        photo: 37389022,
        description: "Cinnamon French toast layered with caramelised banana and warm syrup.",
        dishes: [
          ["Main", "French toast", "Two thick slices coated in egg and cinnamon"],
          ["Fruit", "Caramel banana", "One sliced banana browned in butter"],
          ["Condiment", "Brown sugar syrup", "25 ml with vanilla"],
          ["Drink", "Milk coffee", "180 ml of hot coffee with milk"],
        ],
      },
      {
        name: "Idli & Vada Morning",
        priceBdt: 245,
        minGuests: 12,
        photo: 14831540,
        description: "Soft idlis and a crisp medu vada with tamarind sambar and coconut chutney.",
        dishes: [
          ["Main", "Idli", "Three steamed rice and lentil cakes"],
          ["Side", "Medu vada", "One savoury lentil fritter"],
          ["Side", "Sambar", "150 ml of tangy lentil stew"],
          ["Condiment", "Coconut chutney", "Fresh coconut with curry leaves"],
        ],
      },
      {
        name: "Lemon Peanut Poha",
        priceBdt: 185,
        minGuests: 15,
        photo: 30769669,
        description:
          "Turmeric rice flakes with roasted peanuts, a fresh lime squeeze and masala tea.",
        dishes: [
          ["Main", "Poha", "220 g of flattened rice with onions and herbs"],
          ["Side", "Roasted peanuts", "25 g of crunchy peanuts"],
          ["Condiment", "Lime and coriander", "Fresh garnish served separately"],
          ["Drink", "Masala chai", "180 ml with ginger and cloves"],
        ],
      },
    ],
  },
  {
    category: "Dinner",
    service:
      "Dinner trays come with serving utensils. Bread, salads and dressings are packed separately.",
    items: [
      {
        name: "Garlic Chicken Alfredo",
        priceBdt: 565,
        minGuests: 10,
        photo: 11220209,
        description:
          "Silky fettuccine in garlic cream with grilled chicken, toast and a lemon salad.",
        dishes: [
          ["Main", "Chicken Alfredo", "300 g of pasta with sliced chicken and cream"],
          ["Side", "Garlic toast", "Two slices of herb butter baguette"],
          ["Side", "Leaf salad", "Lettuce and cucumber with lemon dressing"],
          ["Dessert", "Cocoa mousse", "One 80 ml chocolate cup"],
        ],
      },
      {
        name: "Pepper Steak Supper",
        priceBdt: 1190,
        minGuests: 8,
        photo: 36788534,
        description:
          "Seared beef steak with buttery mash, seasonal vegetables and peppercorn sauce.",
        dishes: [
          ["Main", "Beef steak", "200 g sirloin with a pepper crust"],
          ["Side", "Potato mash", "150 g whipped with butter"],
          ["Side", "Sauteed vegetables", "Carrot, beans and broccoli"],
          ["Condiment", "Peppercorn sauce", "50 ml of creamy pan sauce"],
        ],
      },
      {
        name: "Lemon Salmon Dinner",
        priceBdt: 1280,
        minGuests: 8,
        photo: 19001607,
        description:
          "Pan-seared salmon with lemon rice, crisp greens and a cool dill yogurt sauce.",
        dishes: [
          ["Main", "Salmon fillet", "170 g with lemon zest and garlic"],
          ["Side", "Lemon rice", "180 g of herb basmati"],
          ["Side", "Garden greens", "Mixed leaves and cucumber"],
          ["Condiment", "Dill yogurt", "Thick yogurt with chopped dill"],
        ],
      },
      {
        name: "Thai Basil Green Curry",
        priceBdt: 595,
        minGuests: 12,
        photo: 38906797,
        description:
          "Chicken in coconut green curry with basil, jasmine rice and a crisp spring roll.",
        dishes: [
          ["Main", "Thai green curry", "180 g of chicken with basil and aubergine"],
          ["Side", "Jasmine rice", "220 g of fragrant steamed rice"],
          ["Starter", "Spring roll", "One crispy vegetable roll"],
          ["Drink", "Lemongrass cooler", "200 ml with fresh lime"],
        ],
      },
      {
        name: "Mushroom Roast Chicken",
        priceBdt: 655,
        minGuests: 10,
        photo: 35736457,
        description:
          "Herb-roasted chicken with garlicky mushrooms and potatoes on a bed of greens.",
        dishes: [
          ["Main", "Roast chicken", "One quarter brushed with herb butter"],
          ["Side", "Garlic mushrooms", "90 g sauteed with parsley"],
          ["Side", "Baby potatoes", "140 g roasted in their skins"],
          ["Condiment", "Pan gravy", "50 ml of onion and thyme gravy"],
        ],
      },
      {
        name: "Chilli Prawn Pasta",
        priceBdt: 745,
        minGuests: 8,
        photo: 28173584,
        description:
          "Garlic prawns and sun-dried tomatoes tossed with pasta, finished with parsley.",
        dishes: [
          ["Main", "Prawn pasta", "280 g of pasta with five prawns"],
          ["Side", "Garlic bread", "Two crisp buttered slices"],
          ["Side", "Green salad", "Rocket, tomato and cucumber"],
          ["Dessert", "Lemon pudding", "One chilled citrus custard"],
        ],
      },
      {
        name: "Orange Glazed Duck",
        priceBdt: 1080,
        minGuests: 12,
        photo: 29333559,
        description: "Slow-roasted duck with charred citrus, fragrant rice and peppery greens.",
        dishes: [
          ["Main", "Roasted duck", "One quarter with a sweet orange glaze"],
          ["Side", "Pilaf rice", "200 g with cinnamon and cloves"],
          ["Side", "Garlic greens", "Seasonal greens tossed in garlic"],
          ["Condiment", "Orange jus", "40 ml of citrus pan sauce"],
        ],
      },
      {
        name: "Sesame Beef Noodles",
        priceBdt: 525,
        minGuests: 12,
        photo: 24405874,
        description: "Beef strips, peppers and sesame noodles tossed in a hot wok with ginger soy.",
        dishes: [
          ["Main", "Beef noodles", "320 g with sliced beef and peppers"],
          ["Starter", "Chicken wontons", "Two crispy dumplings"],
          ["Side", "Cucumber pickle", "Lightly sweetened rice vinegar dressing"],
          ["Drink", "Iced tea", "200 ml of lemon black tea"],
        ],
      },
      {
        name: "Golden Fish & Chips",
        priceBdt: 575,
        minGuests: 10,
        photo: 14924014,
        description:
          "Crisp battered fish, thick-cut fries and minted peas with tangy tartar sauce.",
        dishes: [
          ["Main", "Fish fillets", "Two battered white fish portions"],
          ["Side", "Potato chips", "150 g of thick-cut fries"],
          ["Side", "Minted peas", "Green peas crushed with mint"],
          ["Condiment", "Tartar sauce", "Pickled cucumber and lemon mayonnaise"],
        ],
      },
      {
        name: "Butter Chicken Night",
        priceBdt: 610,
        minGuests: 12,
        photo: 10615283,
        description:
          "Charred chicken in tomato butter gravy with naan, jeera rice and gulab jamun.",
        dishes: [
          ["Main", "Butter chicken", "170 g of boneless chicken in a mild sauce"],
          ["Side", "Butter naan", "One tandoor-baked flatbread"],
          ["Side", "Jeera rice", "160 g with toasted cumin"],
          ["Dessert", "Gulab jamun", "Two small dumplings in cardamom syrup"],
        ],
      },
    ],
  },
  {
    category: "Wedding",
    service:
      "Served buffet-style in covered trays. Drinks and desserts are portioned separately for each guest.",
    items: [
      {
        name: "Biye Bari Roast & Polao",
        priceBdt: 875,
        minGuests: 60,
        photo: "1775039983787-3fe9b416c545",
        description:
          "Glazed chicken roast on fragrant polao with a beef shami kebab and chilled firni.",
        dishes: [
          ["Main", "Biye bari roast", "One chicken quarter in a sweet onion glaze"],
          ["Side", "Ghee polao", "250 g of chinigura rice with fried onions"],
          ["Starter", "Beef shami", "One kebab with split chickpeas"],
          ["Dessert", "Shahi firni", "One cup with cardamom and pistachio"],
        ],
      },
      {
        name: "Old Dhaka Kacchi",
        priceBdt: 1090,
        minGuests: 50,
        photo: "1633945274309-2c16c9682a8c",
        description:
          "Mutton and potatoes slow-cooked under basmati rice, with shami kebab and borhani.",
        dishes: [
          ["Main", "Mutton kacchi", "400 g of layered biryani with a whole potato"],
          ["Starter", "Shami kebab", "One beef and lentil patty"],
          ["Drink", "Borhani", "200 ml of chilled spiced yogurt"],
          ["Dessert", "Jorda", "100 g of sweet saffron rice"],
        ],
      },
      {
        name: "Mehendi Chicken Biryani",
        priceBdt: 725,
        minGuests: 35,
        photo: 6260921,
        description: "A festive chicken biryani with golden potato, onion salad and mango lassi.",
        dishes: [
          ["Main", "Chicken biryani", "350 g with a roasted drumstick and potato"],
          ["Side", "Onion salad", "Lime, red onion and fresh cucumber"],
          ["Drink", "Mango lassi", "200 ml of mango and yogurt"],
          ["Dessert", "Shondesh", "One soft chhana sweet"],
        ],
      },
      {
        name: "Royal Lamb Reception",
        priceBdt: 1375,
        minGuests: 60,
        photo: 27359375,
        description: "Roast lamb and spiced basmati with roasted vegetables and a cool mint raita.",
        dishes: [
          ["Main", "Roast lamb", "190 g with ginger, garlic and warm spices"],
          ["Side", "Basmati pilaf", "250 g with golden raisins"],
          ["Side", "Roasted vegetables", "Carrots, peppers and onions"],
          ["Condiment", "Mint raita", "Fresh mint and cucumber yogurt"],
        ],
      },
      {
        name: "Holud Grill & Rice",
        priceBdt: 825,
        minGuests: 40,
        photo: 17650170,
        description:
          "Turmeric and lemon chicken served over golden rice with chilli chutney and mishti doi.",
        dishes: [
          ["Main", "Holud chicken", "One grilled chicken quarter with lemon"],
          ["Side", "Golden polao", "240 g of turmeric and ghee rice"],
          ["Condiment", "Green chutney", "Fresh chilli, lime and coriander"],
          ["Dessert", "Mishti doi", "One 100 g clay cup"],
        ],
      },
      {
        name: "Coastal Prawn Reception",
        priceBdt: 1240,
        minGuests: 50,
        photo: 10914154,
        description:
          "Grilled king prawns on fragrant rice with lime butter and chilled coconut pudding.",
        dishes: [
          ["Main", "King prawns", "Four large prawns brushed with garlic"],
          ["Side", "Spiced basmati", "230 g with saffron and toasted cashews"],
          ["Condiment", "Lime butter", "Warm butter with lime zest"],
          ["Dessert", "Coconut pudding", "100 ml with toasted coconut"],
        ],
      },
      {
        name: "Garden Nikah Tikka",
        priceBdt: 930,
        minGuests: 35,
        photo: "1781332152696-06a38ebca233",
        description:
          "Fresh mint and coriander chicken tikka with light pilaf, salad and rose sherbet.",
        dishes: [
          ["Main", "Hariyali tikka", "Five boneless pieces marinated in green herbs"],
          ["Side", "Pea pilaf", "220 g of basmati with sweet peas"],
          ["Side", "Garden salad", "Lettuce, red onion and cucumber"],
          ["Drink", "Rose sherbet", "200 ml with lemon and basil seeds"],
        ],
      },
      {
        name: "Nawabi Mutton Biryani",
        priceBdt: 1160,
        minGuests: 50,
        photo: 35267287,
        description: "Mutton biryani with rich salan, a crisp salad and saffron yogurt.",
        dishes: [
          ["Main", "Mutton biryani", "380 g of dum-cooked rice and mutton"],
          ["Side", "Salan", "100 ml of spiced sesame gravy"],
          ["Side", "Shahi salad", "Carrot ribbons, cucumber and tomato"],
          ["Dessert", "Saffron doi", "One 100 g cup of sweet yogurt"],
        ],
      },
      {
        name: "Chingri & Polao Dawat",
        priceBdt: 1080,
        minGuests: 40,
        photo: 9809033,
        description:
          "Prawns in green chilli and coriander gravy with ghee rice and sweet rasmalai.",
        dishes: [
          ["Main", "Chingri curry", "Five prawns simmered with coriander"],
          ["Side", "Plain polao", "240 g of aromatic chinigura rice"],
          ["Starter", "Chicken cutlet", "One breadcrumb-coated chicken patty"],
          ["Dessert", "Rasmalai", "Two small dumplings in saffron milk"],
        ],
      },
      {
        name: "Matir Hari Walima",
        priceBdt: 980,
        minGuests: 60,
        photo: "1777613112957-a43891adf2fd",
        description:
          "A Bengali spread of beef bhuna, village chicken and steamed rice with date molasses doi.",
        dishes: [
          ["Main", "Beef bhuna", "140 g of slow-cooked beef and onion"],
          ["Main", "Chicken curry", "One bone-in piece with potato"],
          ["Side", "Steamed rice", "250 g of fine-grain rice"],
          ["Dessert", "Gur doi", "100 g of date molasses yogurt"],
        ],
      },
    ],
  },
  {
    category: "Birthday Buffet",
    service:
      "Savoury dishes come on sharing platters. Desserts are portioned by guest count, with plates and napkins included.",
    items: [
      {
        name: "Confetti Cake Party",
        priceBdt: 495,
        minGuests: 15,
        photo: 9405269,
        description:
          "A sprinkle-covered vanilla cake with chicken sliders, potato smiles and pink lemonade.",
        dishes: [
          ["Dessert", "Confetti cake", "One slice of vanilla sponge with pink frosting"],
          ["Main", "Chicken slider", "One mini bun with a grilled chicken patty"],
          ["Side", "Potato smiles", "Four crisp potato bites"],
          ["Drink", "Pink lemonade", "180 ml with berry syrup"],
        ],
      },
      {
        name: "Chocolate Fudge Birthday",
        priceBdt: 555,
        minGuests: 12,
        photo: 19651179,
        description: "Dark chocolate cake follows cheesy pasta and crispy chicken strips.",
        dishes: [
          ["Dessert", "Fudge cake", "One slice with whipped chocolate ganache"],
          ["Main", "Cheesy pasta", "160 g of baked macaroni"],
          ["Side", "Chicken strips", "Two breaded breast strips"],
          ["Drink", "Orange punch", "180 ml of chilled citrus punch"],
        ],
      },
      {
        name: "Little Slider Buffet",
        priceBdt: 465,
        minGuests: 20,
        photo: 7015324,
        description:
          "Mini cheeseburgers with sesame buns, seasoned fries and a chocolate chip cookie.",
        dishes: [
          ["Main", "Mini cheeseburgers", "Two small beef burgers with cheddar"],
          ["Side", "Seasoned fries", "100 g of lightly spiced fries"],
          ["Dessert", "Chocolate chip cookie", "One soft-baked cookie"],
          ["Drink", "Apple juice", "180 ml fruit juice"],
        ],
      },
      {
        name: "Pizza & Peppers Party",
        priceBdt: 525,
        minGuests: 16,
        photo: 5639555,
        description: "Chicken pizza with sweet peppers, garlic knots and a vanilla ice cream cup.",
        dishes: [
          ["Main", "Chicken pizza", "Two slices with mozzarella and capsicum"],
          ["Side", "Garlic knots", "Two mini bread rolls"],
          ["Dessert", "Vanilla ice cream", "One 90 ml cup"],
          ["Drink", "Citrus fizz", "200 ml sparkling lime drink"],
        ],
      },
      {
        name: "Sprinkle Cupcake Picnic",
        priceBdt: 365,
        minGuests: 15,
        photo: 35227476,
        description:
          "Vanilla cupcakes with rainbow sprinkles, pinwheel sandwiches and fruit skewers.",
        dishes: [
          ["Dessert", "Vanilla cupcake", "One buttercream cupcake with sprinkles"],
          ["Snack", "Chicken pinwheels", "Three rolled chicken sandwiches"],
          ["Fruit", "Fruit skewer", "Melon, grape and pineapple pieces"],
          ["Drink", "Lemon squash", "180 ml served chilled"],
        ],
      },
      {
        name: "Spaghetti Celebration",
        priceBdt: 510,
        minGuests: 12,
        photo: 9617397,
        description:
          "Tomato spaghetti and mini beef meatballs with garlic toast and a brownie square.",
        dishes: [
          ["Main", "Spaghetti", "180 g tossed in tomato basil sauce"],
          ["Side", "Beef meatballs", "Three oven-baked meatballs"],
          ["Side", "Garlic toast", "One slice with parsley butter"],
          ["Dessert", "Fudge brownie", "One 55 g chocolate square"],
        ],
      },
      {
        name: "Strawberry Ribbon Party",
        priceBdt: 595,
        minGuests: 15,
        photo: 31482558,
        description:
          "Strawberry cream cake paired with grilled chicken sandwiches and potato wedges.",
        dishes: [
          ["Dessert", "Strawberry cake", "One slice with berries and whipped cream"],
          ["Main", "Chicken sandwich", "Two triangles with lettuce and chicken"],
          ["Side", "Potato wedges", "100 g of herb-dusted wedges"],
          ["Drink", "Strawberry milk", "180 ml of chilled berry milk"],
        ],
      },
      {
        name: "Crunchy Chicken Birthday",
        priceBdt: 490,
        minGuests: 15,
        photo: 36879227,
        description: "Crispy chicken with fries, creamy slaw and a small chocolate muffin.",
        dishes: [
          ["Main", "Fried chicken", "Two mild, crunchy chicken pieces"],
          ["Side", "French fries", "100 g of thin-cut fries"],
          ["Side", "Coleslaw", "Shredded cabbage and carrot in creamy dressing"],
          ["Dessert", "Chocolate muffin", "One 60 g muffin"],
        ],
      },
      {
        name: "Brownie Sundae Bash",
        priceBdt: 475,
        minGuests: 12,
        photo: 33674421,
        description:
          "Warm walnut brownie with vanilla ice cream after a mini chicken wrap and chips.",
        dishes: [
          ["Dessert", "Brownie sundae", "One nut brownie with a scoop of vanilla"],
          ["Main", "Chicken wrap", "One small tortilla with grilled chicken"],
          ["Side", "Tortilla chips", "60 g of corn chips"],
          ["Drink", "Peach iced tea", "180 ml with a slice of lemon"],
        ],
      },
      {
        name: "Chicken Lollipop Buffet",
        priceBdt: 545,
        minGuests: 18,
        photo: 29631422,
        description: "Crisp chicken lollipops with fried rice, dipping sauce and caramel pudding.",
        dishes: [
          ["Main", "Chicken lollipops", "Three crumbed chicken drumettes"],
          ["Side", "Fried rice", "180 g with egg, carrot and peas"],
          ["Condiment", "Sweet chilli sauce", "One mild dipping cup"],
          ["Dessert", "Caramel pudding", "One 90 ml egg custard"],
        ],
      },
    ],
  },
  {
    category: "Corporate Dining",
    service:
      "Labelled single-guest meal boxes include cutlery and a napkin. Dressings travel in sealed cups.",
    items: [
      {
        name: "Team Lunch Bento",
        priceBdt: 365,
        minGuests: 15,
        photo: 32287751,
        description:
          "Shredded chicken, rice and colourful steamed vegetables in a divided lunch box.",
        dishes: [
          ["Main", "Pepper chicken", "130 g of shredded chicken with black pepper"],
          ["Side", "Steamed rice", "180 g of white rice"],
          ["Side", "Garden vegetables", "Broccoli, carrot and green beans"],
          ["Condiment", "Sesame dressing", "25 ml of sesame and soy dressing"],
        ],
      },
      {
        name: "Boardroom Chicken Wrap",
        priceBdt: 345,
        minGuests: 12,
        photo: 12737661,
        description: "Grilled chicken and crisp lettuce in a soft wrap with two dips and fruit.",
        dishes: [
          ["Main", "Chicken wrap", "One whole wrap cut into halves"],
          ["Condiment", "Garlic mayo", "20 ml with roasted garlic"],
          ["Condiment", "Chilli sauce", "One sweet chilli dip"],
          ["Fruit", "Fruit cup", "100 g of seasonal fruit"],
        ],
      },
      {
        name: "Meeting Room Caesar",
        priceBdt: 395,
        minGuests: 10,
        photo: 35532838,
        description: "A crisp chicken Caesar salad with parmesan, garlic croutons and an iced tea.",
        dishes: [
          ["Main", "Chicken Caesar", "Grilled chicken, romaine and shaved parmesan"],
          ["Side", "Garlic croutons", "30 g of toasted bread cubes"],
          ["Condiment", "Caesar dressing", "30 ml packed on the side"],
          ["Drink", "Lemon iced tea", "200 ml with fresh lemon"],
        ],
      },
      {
        name: "Teriyaki Training Bowl",
        priceBdt: 465,
        minGuests: 15,
        photo: 30507472,
        description: "Glazed chicken with Japanese-style rice, a soft egg and pickled cucumber.",
        dishes: [
          ["Main", "Teriyaki chicken", "140 g of soy-glazed chicken thigh"],
          ["Side", "Short-grain rice", "200 g steamed with a pinch of salt"],
          ["Side", "Poached egg", "One soft egg with spring onion"],
          ["Side", "Cucumber pickle", "Light vinegar and sesame dressing"],
        ],
      },
      {
        name: "Conference Curry Box",
        priceBdt: 390,
        minGuests: 20,
        photo: 5695609,
        description:
          "Chicken curry and vegetable fried rice with fresh salad and a little sweet doi.",
        dishes: [
          ["Main", "Masala chicken", "Two pieces in thick onion gravy"],
          ["Side", "Vegetable fried rice", "210 g with carrot, beans and peas"],
          ["Side", "Salad cup", "Cucumber and carrot with lime"],
          ["Dessert", "Sweet doi", "80 g of caramelised yogurt"],
        ],
      },
      {
        name: "Workshop Burger Break",
        priceBdt: 425,
        minGuests: 12,
        photo: 1269665,
        description:
          "A toasted bun with grilled beef, melted cheese and lettuce, plus wedges and juice.",
        dishes: [
          ["Main", "Beef cheeseburger", "One 110 g patty with cheddar and lettuce"],
          ["Side", "Potato wedges", "100 g with mild paprika"],
          ["Condiment", "Tomato relish", "One 20 ml cup"],
          ["Drink", "Orange juice", "200 ml juice carton"],
        ],
      },
      {
        name: "Vegetable Toastie Box",
        priceBdt: 255,
        minGuests: 15,
        photo: 29699515,
        description: "Toasted vegetable and cheese sandwiches with slaw, an apple and black tea.",
        dishes: [
          ["Main", "Grilled toastie", "Two triangles with peppers, corn and cheese"],
          ["Side", "Cabbage slaw", "60 g of carrot and cabbage slaw"],
          ["Fruit", "Fresh apple", "One small apple"],
          ["Drink", "Black tea", "180 ml with lemon"],
        ],
      },
      {
        name: "Desk Lunch Pasta Salad",
        priceBdt: 385,
        minGuests: 10,
        photo: 17942482,
        description:
          "Crispy chicken, spiral pasta and fresh vegetables with egg and a mustard dressing.",
        dishes: [
          ["Main", "Chicken pasta salad", "240 g of fusilli, lettuce and crispy chicken"],
          ["Side", "Boiled egg", "One egg cut into wedges"],
          ["Condiment", "Honey mustard", "25 ml of tangy dressing"],
          ["Drink", "Apple juice", "180 ml juice carton"],
        ],
      },
      {
        name: "Seminar Croissant Box",
        priceBdt: 315,
        minGuests: 15,
        photo: 30380530,
        description:
          "Buttery cheese croissant with fresh greens, yogurt dip and a coffee break treat.",
        dishes: [
          ["Main", "Cheese croissant", "One filled croissant with lettuce and cheese"],
          ["Condiment", "Yogurt dip", "One herb yogurt cup"],
          ["Dessert", "Oat cookie", "One 40 g raisin cookie"],
          ["Drink", "Milk coffee", "180 ml served from a flask"],
        ],
      },
      {
        name: "Late Shift Noodles",
        priceBdt: 355,
        minGuests: 15,
        photo: 40690437,
        description:
          "Wok-fried chicken noodles with a crisp roll, chilli vinegar and chilled lemon tea.",
        dishes: [
          ["Main", "Chicken noodles", "280 g with cabbage, carrot and spring onion"],
          ["Starter", "Vegetable roll", "One crispy pastry roll"],
          ["Condiment", "Chilli vinegar", "One 20 ml sachet"],
          ["Drink", "Iced lemon tea", "200 ml of chilled black tea"],
        ],
      },
    ],
  },
  {
    category: "Family Feast",
    service:
      "Shared platters are portioned to the number of guests. Rice, curries and salads arrive in separate containers.",
    items: [
      {
        name: "Bengali Fish & Rice",
        priceBdt: 425,
        minGuests: 8,
        photo: 8084934,
        description:
          "Homestyle fish curry with fresh lime, rice, lentils and mustard potato bhorta.",
        dishes: [
          ["Main", "Fish jhol", "One thick fish steak with tomato and chilli"],
          ["Side", "Steamed rice", "230 g of miniket rice"],
          ["Side", "Garlic dal", "150 ml of red lentils"],
          ["Side", "Aloo bhorta", "80 g of mashed potato with mustard oil"],
        ],
      },
      {
        name: "Family Fried Rice Wok",
        priceBdt: 395,
        minGuests: 8,
        photo: 12052350,
        description: "Chicken and pepper fried rice with hot garlic vegetables and crispy wontons.",
        dishes: [
          ["Main", "Chicken fried rice", "300 g with egg and sweet peppers"],
          ["Side", "Garlic vegetables", "Stir-fried beans, carrots and cabbage"],
          ["Starter", "Chicken wontons", "Two crisp dumplings"],
          ["Condiment", "Sweet chilli dip", "One 25 ml portion"],
        ],
      },
      {
        name: "Murgh Makhani Feast",
        priceBdt: 585,
        minGuests: 8,
        photo: 9609844,
        description:
          "Creamy butter chicken and naan with cumin rice and a family favourite, mishti doi.",
        dishes: [
          ["Main", "Murgh makhani", "160 g of chicken in butter and tomato sauce"],
          ["Side", "Tandoori naan", "One soft flatbread"],
          ["Side", "Cumin rice", "150 g of lightly spiced rice"],
          ["Dessert", "Mishti doi", "One chilled yogurt cup"],
        ],
      },
      {
        name: "Tandoori Family Platter",
        priceBdt: 695,
        minGuests: 10,
        photo: 9792458,
        description:
          "Charred tandoori chicken and a rich lentil curry with fluffy rice and mint chutney.",
        dishes: [
          ["Main", "Tandoori chicken", "One quarter marinated in yogurt and chilli"],
          ["Side", "Dal makhani", "120 ml of buttery black lentils"],
          ["Side", "Plain polao", "200 g of fragrant rice"],
          ["Condiment", "Mint chutney", "Fresh herbs with lime and cumin"],
        ],
      },
      {
        name: "Sunday Dum Biryani",
        priceBdt: 535,
        minGuests: 8,
        photo: 28674660,
        description:
          "A family pot of chicken biryani with crisp onions, spiced gravy and cool raita.",
        dishes: [
          ["Main", "Chicken biryani", "350 g with saffron rice and chicken"],
          ["Side", "Salan", "100 ml of onion and chilli gravy"],
          ["Side", "Cucumber raita", "80 g of seasoned yogurt"],
          ["Dessert", "Rice kheer", "One 90 ml cup with cardamom"],
        ],
      },
      {
        name: "Grill & Rice Reunion",
        priceBdt: 495,
        minGuests: 8,
        photo: 11299745,
        description: "Grilled chicken with vegetable fried rice, buttered greens and tomato salsa.",
        dishes: [
          ["Main", "Grilled chicken", "One thigh with a smoky spice rub"],
          ["Side", "Fried rice", "200 g with peas, egg and carrot"],
          ["Side", "Buttered greens", "Beans and cabbage with garlic"],
          ["Condiment", "Tomato salsa", "Chopped tomato with lime and herbs"],
        ],
      },
      {
        name: "Clay Pot Fish Dawat",
        priceBdt: 625,
        minGuests: 10,
        photo: 12081454,
        description:
          "Two fish favourites on one table, crisp pan-fried fish and a gentle curry with rice.",
        dishes: [
          ["Main", "Clay pot curry", "One fish portion in ginger gravy"],
          ["Main", "Fish fry", "One small steak with a turmeric crust"],
          ["Side", "Steamed rice", "240 g of white rice"],
          ["Condiment", "Tamarind chutney", "Sweet and tangy tetul sauce"],
        ],
      },
      {
        name: "Chicken Handi & Naan",
        priceBdt: 560,
        minGuests: 8,
        photo: 29685054,
        description:
          "Chicken simmered in a creamy tomato handi with warm naan, onion salad and lassi.",
        dishes: [
          ["Main", "Chicken handi", "170 g in a rich tomato and cream gravy"],
          ["Side", "Garlic naan", "One flatbread brushed with garlic butter"],
          ["Side", "Onion salad", "Red onion with coriander and lime"],
          ["Drink", "Salted lassi", "180 ml with roasted cumin"],
        ],
      },
      {
        name: "Carrot & Beef Polao",
        priceBdt: 625,
        minGuests: 10,
        photo: 9553317,
        description:
          "Slow-cooked beef and sweet carrots folded through spiced rice with a side of kebab.",
        dishes: [
          ["Main", "Beef polao", "350 g with carrot, raisins and onion"],
          ["Starter", "Seekh kebab", "One grilled minced beef skewer"],
          ["Side", "Tomato salad", "Tomato and cucumber with lime"],
          ["Drink", "Borhani", "180 ml of spiced yogurt drink"],
        ],
      },
      {
        name: "Banana Leaf Family Thali",
        priceBdt: 540,
        minGuests: 10,
        photo: 13243817,
        description: "Crisp fish, vegetable curry and rice served with a spoon of coconut relish.",
        dishes: [
          ["Main", "Pan-fried fish", "One spiced fillet with curry leaves"],
          ["Side", "Vegetable curry", "120 g of gently spiced seasonal vegetables"],
          ["Side", "Steamed rice", "220 g of fine-grain rice"],
          ["Condiment", "Coconut relish", "Grated coconut with green chilli and lime"],
        ],
      },
    ],
  },
  {
    category: "Outdoor Grill",
    service:
      "Grilled food comes ready to serve in covered trays. This menu includes sauces and serving tongs, with no on-site grill required.",
    items: [
      {
        name: "Lime & Rosemary Fish",
        priceBdt: 775,
        minGuests: 10,
        photo: 37534683,
        description: "Whole grilled fish with rosemary and lime, paired with butter rice and slaw.",
        dishes: [
          ["Main", "Grilled fish", "One small whole fish with garlic and herbs"],
          ["Side", "Butter rice", "180 g of long-grain rice"],
          ["Side", "Citrus slaw", "Shredded cabbage and carrot with lime"],
          ["Condiment", "Garlic butter", "One 30 ml portion"],
        ],
      },
      {
        name: "Garlic Prawn Skewers",
        priceBdt: 840,
        minGuests: 12,
        photo: 4049492,
        description:
          "Flame-grilled prawns with parsley, garlic and lemon alongside herbed rice and corn.",
        dishes: [
          ["Main", "Prawn skewers", "Two skewers with three prawns each"],
          ["Side", "Herbed rice", "180 g of rice with chopped parsley"],
          ["Side", "Grilled corn", "Half a cob brushed with butter"],
          ["Condiment", "Lemon aioli", "Garlic mayo with lemon zest"],
        ],
      },
      {
        name: "Smoky Seekh Picnic",
        priceBdt: 510,
        minGuests: 15,
        photo: 6522658,
        description: "Charcoal beef seekh kebabs with soft naan, onion rings and a cool mint dip.",
        dishes: [
          ["Main", "Beef seekh kebab", "Two skewers with coriander and cumin"],
          ["Side", "Naan", "One warm flatbread"],
          ["Side", "Onion rings", "Raw red onion with lime and green chilli"],
          ["Condiment", "Mint yogurt", "50 g of chilled herb dip"],
        ],
      },
      {
        name: "Charcoal Chicken Tikka",
        priceBdt: 495,
        minGuests: 15,
        photo: 9646858,
        description:
          "Chicken tikka cooked over charcoal with garlic naan, cucumber salad and chutney.",
        dishes: [
          ["Main", "Chicken tikka", "Two skewers of boneless marinated chicken"],
          ["Side", "Garlic naan", "One flatbread with garlic butter"],
          ["Side", "Cucumber salad", "Lime and cracked pepper dressing"],
          ["Condiment", "Coriander chutney", "One cup of green herb chutney"],
        ],
      },
      {
        name: "Rosemary Lamb Chops",
        priceBdt: 1290,
        minGuests: 10,
        photo: 5175620,
        description:
          "Herb-rubbed lamb chops grilled over a hot flame with potatoes and mint sauce.",
        dishes: [
          ["Main", "Lamb chops", "Two bone-in chops with garlic and rosemary"],
          ["Side", "Roast potatoes", "150 g of skin-on potatoes"],
          ["Side", "Grilled peppers", "Red and yellow capsicum strips"],
          ["Condiment", "Mint sauce", "Fresh mint with lemon and vinegar"],
        ],
      },
      {
        name: "BBQ Wing Basket",
        priceBdt: 420,
        minGuests: 12,
        photo: 8862753,
        description: "Smoky chicken wings with a creamy dip, potato wedges and iced lemonade.",
        dishes: [
          ["Main", "Barbecue wings", "Six wings tossed in a smoky glaze"],
          ["Side", "Potato wedges", "100 g with cracked pepper"],
          ["Condiment", "Herb dip", "One 40 ml yogurt and garlic cup"],
          ["Drink", "Lemonade", "200 ml with crushed mint"],
        ],
      },
      {
        name: "Tricolour Paneer Grill",
        priceBdt: 470,
        minGuests: 10,
        photo: 36701470,
        description:
          "Three marinades give these paneer skewers their colours, with naan and green chutney.",
        dishes: [
          ["Main", "Paneer skewers", "Six cubes with mint, malai and chilli rubs"],
          ["Side", "Butter naan", "One warm tandoori bread"],
          ["Side", "Crunchy salad", "Cucumber, carrot and onion"],
          ["Condiment", "Mint chutney", "One portion with lime and ginger"],
        ],
      },
      {
        name: "Campfire Beef Wrap",
        priceBdt: 385,
        minGuests: 12,
        photo: 34318137,
        description:
          "Grilled beef shawarma with tomato and lettuce in warm bread, served with fries.",
        dishes: [
          ["Main", "Beef shawarma", "One rolled flatbread with spiced beef"],
          ["Side", "Seasoned fries", "100 g with paprika and salt"],
          ["Condiment", "Tahini dip", "30 ml with lemon and garlic"],
          ["Drink", "Mint cooler", "180 ml of mint and lime drink"],
        ],
      },
      {
        name: "Slow BBQ Beef Ribs",
        priceBdt: 1150,
        minGuests: 10,
        photo: 29030327,
        description:
          "Beef ribs brushed with a pepper glaze, served with buttery mash and pickled slaw.",
        dishes: [
          ["Main", "Beef ribs", "250 g of slow-roasted bone-in beef"],
          ["Side", "Potato mash", "150 g with butter and black pepper"],
          ["Side", "Pickled slaw", "Cabbage and carrot in vinegar"],
          ["Condiment", "BBQ glaze", "Smoked tomato and molasses sauce"],
        ],
      },
      {
        name: "Lemon Half Chicken",
        priceBdt: 695,
        minGuests: 12,
        photo: 8408989,
        description:
          "Half a chicken grilled with lemon and red onion, paired with spiced rice and corn.",
        dishes: [
          ["Main", "Grilled half chicken", "Half a bird marinated with lemon and garlic"],
          ["Side", "Spiced rice", "180 g with bay leaf and cumin"],
          ["Side", "Corn on the cob", "Half a cob with chilli butter"],
          ["Condiment", "Garlic sauce", "Thick garlic and lemon dip"],
        ],
      },
    ],
  },
  {
    category: "Mezban",
    service:
      "Community-style service with separate pots for rice, meat and dal. Fresh lime and green chillies are served on the side.",
    items: [
      {
        name: "Chattogram Red Beef",
        priceBdt: 595,
        minGuests: 50,
        photo: 15131224,
        description:
          "Traditional red beef curry with roasted spices, white rice and chunky chana dal.",
        dishes: [
          ["Main", "Mezbani beef", "180 g of beef in red chilli and cumin gravy"],
          ["Side", "White rice", "270 g of steamed rice"],
          ["Side", "Chana dal", "150 ml of split chickpeas with garlic"],
          ["Side", "Onion salad", "Onion, lime and green chilli"],
        ],
      },
      {
        name: "Clay Pot Beef Mezban",
        priceBdt: 650,
        minGuests: 40,
        photo: 9392998,
        description:
          "Slow-cooked beef with whole green chillies and garlic, served with rice and dal.",
        dishes: [
          ["Main", "Handi beef", "190 g cooked with garlic and green chilli"],
          ["Side", "Steamed rice", "260 g of fine-grain rice"],
          ["Side", "Moong dal", "150 ml with roasted cumin"],
          ["Condiment", "Chilli relish", "Crushed green chilli with mustard oil"],
        ],
      },
      {
        name: "Village Mezban Thala",
        priceBdt: 720,
        minGuests: 60,
        photo: 38816975,
        description:
          "A village-style platter of beef curry, lentils, rice and a fiery dried chilli bhorta.",
        dishes: [
          ["Main", "Spiced beef", "180 g simmered with onion and whole spices"],
          ["Side", "Steamed rice", "260 g served on a banana leaf"],
          ["Side", "Booter dal", "150 ml of ginger-scented chana dal"],
          ["Side", "Morich bhorta", "Roasted red chilli with sliced onion"],
        ],
      },
      {
        name: "Kala Bhuna & Rice",
        priceBdt: 795,
        minGuests: 40,
        photo: 21385827,
        description:
          "Dark beef bhuna, patiently browned with onions and spices, served with rice and dal.",
        dishes: [
          ["Main", "Kala bhuna", "180 g of slow-browned beef with fried onion"],
          ["Side", "Plain rice", "250 g of white rice"],
          ["Side", "Garlic dal", "150 ml of yellow lentils with garlic"],
          ["Side", "Lime salad", "Onion rings, cucumber and fresh lime"],
        ],
      },
      {
        name: "Bakarkhani Beef Table",
        priceBdt: 525,
        minGuests: 30,
        photo: 6419700,
        description: "Rich beef curry with soft roti and crisp bakarkhani for a smaller gathering.",
        dishes: [
          ["Main", "Beef bhuna", "160 g of beef with coriander and onion"],
          ["Side", "Whole-wheat roti", "Two soft flatbreads"],
          ["Side", "Bakarkhani", "One flaky, lightly salted bread"],
          ["Drink", "Borhani", "180 ml with mint and mustard"],
        ],
      },
      {
        name: "Red Chilli Beef Jhol",
        priceBdt: 555,
        minGuests: 50,
        photo: 8321980,
        description:
          "A lighter beef jhol with red chilli, ginger and fresh coriander over hot rice.",
        dishes: [
          ["Main", "Beef jhol", "170 g of beef with a ladle of thin gravy"],
          ["Side", "White rice", "260 g of steamed rice"],
          ["Side", "Chana dal", "140 ml of split chickpea dal"],
          ["Condiment", "Tamarind pickle", "Sweet and sharp tetul achar"],
        ],
      },
      {
        name: "Mezbani Mutton Special",
        priceBdt: 920,
        minGuests: 40,
        photo: 9609846,
        description: "Bone-in mutton in a rich roasted spice gravy with chana dal and white rice.",
        dishes: [
          ["Main", "Mutton curry", "200 g slow-cooked with cardamom and chilli"],
          ["Side", "Steamed rice", "250 g of long-grain rice"],
          ["Side", "Booter dal", "150 ml of chickpeas with ginger"],
          ["Dessert", "Sweet yogurt", "One 90 g cup of mishti doi"],
        ],
      },
      {
        name: "Coastal Beef & Bhorta",
        priceBdt: 675,
        minGuests: 45,
        photo: 8983400,
        description: "Aromatic beef curry with rice, mustard potato bhorta and smoky aubergine.",
        dishes: [
          ["Main", "Mezbani gosht", "180 g of beef in a cumin and chilli gravy"],
          ["Side", "White rice", "250 g of steamed rice"],
          ["Side", "Aloo bhorta", "Potato mashed with roasted chilli"],
          ["Side", "Begun bhorta", "Charred aubergine with mustard oil"],
        ],
      },
      {
        name: "Chana Dal & Beef Mezban",
        priceBdt: 485,
        minGuests: 60,
        photo: 28674705,
        description: "Slow-simmered chickpeas with tender beef, coriander rice and cucumber salad.",
        dishes: [
          ["Main", "Dal gosht", "220 g of chana dal cooked with beef chunks"],
          ["Side", "Coriander rice", "250 g of steamed rice with fresh herbs"],
          ["Side", "Cucumber salad", "Thin cucumber rounds with black salt"],
          ["Condiment", "Mango pickle", "Mustard oil and green mango relish"],
        ],
      },
      {
        name: "Chattogram Grand Dawat",
        priceBdt: 975,
        minGuests: 75,
        photo: 35978184,
        description:
          "A full Mezban spread with red beef curry, kala bhuna, split chickpeas and rice.",
        dishes: [
          ["Main", "Red beef curry", "140 g of beef with a generous ladle of gravy"],
          ["Main", "Kala bhuna", "100 g of dark roasted beef"],
          ["Side", "Chana dal", "150 ml with onion and toasted cumin"],
          ["Side", "Steamed rice", "280 g of fine-grain rice"],
        ],
      },
    ],
  },
  {
    category: "Party Snacks",
    service:
      "Bite-sized portions are arranged on sharing trays. Dips and drinks are packed separately with napkins and cocktail picks.",
    items: [
      {
        name: "Golden Spring Roll Tray",
        priceBdt: 220,
        minGuests: 15,
        photo: 12356601,
        description:
          "Crisp vegetable spring rolls, sweet chilli sauce and a cooling mint lemonade.",
        dishes: [
          ["Snack", "Spring rolls", "Three rolls filled with cabbage and carrot"],
          ["Condiment", "Sweet chilli sauce", "One 25 ml dipping cup"],
          ["Side", "Cucumber sticks", "Fresh cucumber with lime salt"],
          ["Drink", "Mint lemonade", "180 ml served chilled"],
        ],
      },
      {
        name: "Toasted Club Triangles",
        priceBdt: 265,
        minGuests: 15,
        photo: 8478417,
        description:
          "Grilled chicken club sandwiches with crisp potato chips and a chilled peach tea.",
        dishes: [
          ["Snack", "Club sandwich", "Three triangles with chicken, egg and lettuce"],
          ["Side", "Potato chips", "40 g of lightly salted chips"],
          ["Condiment", "Garlic mayo", "One 20 ml cup"],
          ["Drink", "Peach tea", "180 ml iced tea"],
        ],
      },
      {
        name: "Falafel Mezze Board",
        priceBdt: 295,
        minGuests: 12,
        photo: 6275183,
        description: "Herby falafel and hummus with soft pita triangles and crunchy pickles.",
        dishes: [
          ["Snack", "Falafel", "Four chickpea and parsley fritters"],
          ["Condiment", "Hummus", "60 g with olive oil and paprika"],
          ["Side", "Pita", "One flatbread cut into wedges"],
          ["Side", "Pickles", "Carrot, cucumber and turnip"],
        ],
      },
      {
        name: "Steamed Chicken Momo",
        priceBdt: 275,
        minGuests: 12,
        photo: 7363671,
        description:
          "Pleated chicken dumplings with roasted tomato achar, sesame dip and clear soup.",
        dishes: [
          ["Snack", "Chicken momo", "Six steamed dumplings with ginger and chicken"],
          ["Condiment", "Tomato achar", "Roasted tomato and red chilli sauce"],
          ["Condiment", "Sesame dip", "Toasted sesame with fresh lime"],
          ["Side", "Clear soup", "120 ml of chicken and spring onion broth"],
        ],
      },
      {
        name: "Crispy Kebab Sticks",
        priceBdt: 235,
        minGuests: 20,
        photo: 36468314,
        description:
          "Golden chicken sticks paired with potato patties, tangy sauce and sweet lime squash.",
        dishes: [
          ["Snack", "Chicken sticks", "Three crumbed chicken skewers"],
          ["Snack", "Aloo chop", "Two potato and herb patties"],
          ["Condiment", "Tamarind dip", "One 25 ml dipping cup"],
          ["Drink", "Lime squash", "180 ml sweet lime drink"],
        ],
      },
      {
        name: "Singara & Chai Break",
        priceBdt: 125,
        minGuests: 20,
        photo: 8970595,
        description:
          "Flaky potato singaras with a small jilapi, fresh onion and a cup of milk tea.",
        dishes: [
          ["Snack", "Singara", "Two pastries filled with potato and peas"],
          ["Side", "Onion and chilli", "Sliced red onion with a green chilli"],
          ["Dessert", "Jilapi", "One syrup-soaked spiral"],
          ["Drink", "Milk tea", "150 ml with ginger and cardamom"],
        ],
      },
      {
        name: "Prawn Tempura Bites",
        priceBdt: 375,
        minGuests: 12,
        photo: 16845598,
        description: "Lightly battered prawns with creamy lemon dip, crunchy slaw and iced tea.",
        dishes: [
          ["Snack", "Prawn tempura", "Four crisp, tail-on prawns"],
          ["Condiment", "Lemon mayo", "One 30 ml citrus dip"],
          ["Side", "Cabbage slaw", "Carrot and cabbage with sesame"],
          ["Drink", "Iced tea", "180 ml of lemon tea"],
        ],
      },
      {
        name: "Fuchka Party Tray",
        priceBdt: 175,
        minGuests: 20,
        photo: 34356403,
        description:
          "Crisp fuchka shells with spiced pea and potato filling, egg and tangy tamarind water.",
        dishes: [
          ["Snack", "Fuchka shells", "Eight crisp shells packed dry"],
          ["Side", "Chotpoti filling", "Spiced peas, potatoes and fresh herbs"],
          ["Side", "Grated egg", "Half a boiled egg finely grated"],
          ["Condiment", "Tetul water", "100 ml of sweet and spicy tamarind water"],
        ],
      },
      {
        name: "Popcorn Chicken Box",
        priceBdt: 260,
        minGuests: 15,
        photo: 28573376,
        description:
          "Bite-sized fried chicken, seasoned wedges and a chilli mayo dip with orange punch.",
        dishes: [
          ["Snack", "Popcorn chicken", "120 g of boneless chicken bites"],
          ["Side", "Potato wedges", "80 g with paprika"],
          ["Condiment", "Chilli mayo", "One 25 ml dipping pot"],
          ["Drink", "Orange punch", "180 ml citrus drink"],
        ],
      },
      {
        name: "Dhaka Street Snack Mix",
        priceBdt: 195,
        minGuests: 20,
        photo: 36468309,
        description:
          "A mix of crispy peyaju, grilled chicken sticks and beguni with tamarind sauce.",
        dishes: [
          ["Snack", "Peyaju", "Two lentil and onion fritters"],
          ["Snack", "Chicken skewer", "One small spiced kebab stick"],
          ["Snack", "Beguni", "Two slices of gram-battered aubergine"],
          ["Condiment", "Tamarind chutney", "One 30 ml cup"],
        ],
      },
    ],
  },
  {
    category: "Vegetarian",
    service:
      "All dishes in this selection are meat-free. Mains and sides come in separate trays with their own serving utensils.",
    items: [
      {
        name: "Palak Paneer Plate",
        priceBdt: 435,
        minGuests: 10,
        photo: 8625948,
        description:
          "Fresh paneer in a velvety spinach gravy with cumin rice, roti and cucumber raita.",
        dishes: [
          ["Main", "Palak paneer", "180 g of paneer and pureed spinach"],
          ["Side", "Jeera rice", "160 g of toasted cumin rice"],
          ["Side", "Roti", "One soft whole-wheat flatbread"],
          ["Side", "Cucumber raita", "70 g of yogurt and cucumber"],
        ],
      },
      {
        name: "Dal Makhani Supper",
        priceBdt: 355,
        minGuests: 12,
        photo: 28674561,
        description:
          "Black lentils slow-cooked with tomato and butter, served with naan and salad.",
        dishes: [
          ["Main", "Dal makhani", "200 ml of black lentils finished with cream"],
          ["Side", "Butter naan", "One tandoor-baked naan"],
          ["Side", "Green salad", "Cucumber and tomato with fresh lemon"],
          ["Condiment", "Mango pickle", "Green mango in mustard oil"],
        ],
      },
      {
        name: "Chana Masala & Roti",
        priceBdt: 265,
        minGuests: 12,
        photo: 9287039,
        description:
          "Chickpeas simmered with tomato and toasted spices, served with rotis and lime slaw.",
        dishes: [
          ["Main", "Chana masala", "180 g of spiced chickpeas with ginger"],
          ["Side", "Whole-wheat roti", "Two soft flatbreads"],
          ["Side", "Lime slaw", "Shredded cabbage, carrot and lime"],
          ["Drink", "Lemon water", "180 ml with a touch of black salt"],
        ],
      },
      {
        name: "Garden Dum Biryani",
        priceBdt: 395,
        minGuests: 12,
        photo: 9213990,
        description:
          "Fragrant vegetable biryani with roasted cauliflower, lemon and a side of raita.",
        dishes: [
          ["Main", "Vegetable biryani", "320 g of basmati with seasonal vegetables"],
          ["Side", "Roast cauliflower", "Three florets with turmeric and cumin"],
          ["Side", "Boondi raita", "80 g of yogurt with gram flour pearls"],
          ["Condiment", "Lemon pickle", "One tangy citrus portion"],
        ],
      },
      {
        name: "Aloo Kofta Curry",
        priceBdt: 345,
        minGuests: 10,
        photo: 36343375,
        description: "Delicate potato dumplings in tomato gravy with peas polao and mint yogurt.",
        dishes: [
          ["Main", "Aloo kofta", "Four potato and herb koftas in curry"],
          ["Side", "Peas polao", "200 g of rice with green peas"],
          ["Side", "Mint yogurt", "70 g with roasted cumin"],
          ["Side", "Carrot salad", "Carrot ribbons and lemon dressing"],
        ],
      },
      {
        name: "Seasonal Sabzi Thali",
        priceBdt: 275,
        minGuests: 15,
        photo: 28579050,
        description: "A colourful mixed vegetable curry with warm rotis, lentils and fresh salad.",
        dishes: [
          ["Main", "Mixed sabzi", "180 g of potatoes, beans, cauliflower and peas"],
          ["Side", "Chapati", "Two whole-wheat breads"],
          ["Side", "Masoor dal", "140 ml of garlic-tempered lentils"],
          ["Side", "Salad", "Tomato, cucumber and coriander"],
        ],
      },
      {
        name: "Bhindi & Dal Thali",
        priceBdt: 320,
        minGuests: 12,
        photo: 35008222,
        description:
          "Pan-fried okra with yellow dal, rice and chapati for a simple vegetarian lunch.",
        dishes: [
          ["Main", "Bhindi bhaji", "150 g of okra with onion and cumin"],
          ["Side", "Yellow dal", "150 ml of moong lentils"],
          ["Side", "Steamed rice", "160 g of white rice"],
          ["Side", "Chapati", "One whole-wheat flatbread"],
        ],
      },
      {
        name: "Tandoori Paneer Skillet",
        priceBdt: 485,
        minGuests: 10,
        photo: 33430556,
        description:
          "Marinated paneer grilled with peppers and onions, paired with naan and chutney.",
        dishes: [
          ["Main", "Paneer tikka", "Six cubes with capsicum and onion"],
          ["Side", "Garlic naan", "One buttered flatbread"],
          ["Side", "Onion salad", "Red onion with lemon and coriander"],
          ["Condiment", "Green chutney", "Fresh mint and green chilli dip"],
        ],
      },
      {
        name: "Masala Dosa Table",
        priceBdt: 295,
        minGuests: 15,
        photo: 20422138,
        description: "Crisp rice and lentil dosa with a potato centre, sambar and coconut chutney.",
        dishes: [
          ["Main", "Masala dosa", "One folded rice and lentil crepe"],
          ["Side", "Potato masala", "100 g with mustard seeds and curry leaves"],
          ["Side", "Sambar", "150 ml of vegetable and lentil stew"],
          ["Condiment", "Coconut chutney", "40 g of fresh coconut relish"],
        ],
      },
      {
        name: "Cashew Vegetable Wok",
        priceBdt: 340,
        minGuests: 12,
        photo: 7593230,
        description:
          "Egg-free vegetable fried rice with toasted cashews, chilli tofu and cucumber pickle.",
        dishes: [
          ["Main", "Cashew fried rice", "260 g of rice with carrots, peas and cashews"],
          ["Side", "Chilli tofu", "100 g of tofu with capsicum and soy"],
          ["Side", "Quick pickle", "Cucumber with ginger and rice vinegar"],
          ["Drink", "Lime tea", "180 ml of chilled tea with lime"],
        ],
      },
    ],
  },
];
