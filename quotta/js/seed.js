/**
 * FormaQuote — Idempotent Starter Seed Data
 * Covers all 22 room types, spec options, room templates, packages, and clauses.
 * Never overwrites existing documents; only creates missing IDs.
 */
import { listCollection, saveDocument } from "./db.js";
import { SCHEMA_VERSION } from "./normalize.js";

export const ROOM_TYPES = [
  { id: "kitchen", label: "Kitchen" },
  { id: "master_bedroom", label: "Master Bedroom" },
  { id: "bedroom", label: "Bedroom" },
  { id: "kids_room", label: "Kids Room" },
  { id: "guest_room", label: "Guest Room" },
  { id: "living_room", label: "Living / TV Unit" },
  { id: "dining", label: "Dining / Crockery" },
  { id: "wardrobe", label: "Wardrobe" },
  { id: "pooja", label: "Pooja Unit" },
  { id: "study", label: "Study / Home Office" },
  { id: "foyer", label: "Foyer / Shoe Rack" },
  { id: "bathroom", label: "Bathroom / Vanity" },
  { id: "balcony", label: "Balcony / Utility" },
  { id: "false_ceiling", label: "False Ceiling" },
  { id: "wall_paneling", label: "Wall Paneling / Painting" },
  { id: "flooring", label: "Flooring" },
  { id: "electrical", label: "Electrical & Lighting" },
  { id: "civil", label: "Civil Work" },
  { id: "loose_furniture", label: "Loose Furniture" },
  { id: "curtains", label: "Curtains & Blinds" },
  { id: "commercial", label: "Commercial / Office" },
  { id: "custom", label: "Custom Room" }
];

export const ROOM_TYPE_MAP = Object.fromEntries(ROOM_TYPES.map((r) => [r.id, r.label]));

export const SEED_SPEC_OPTIONS = [
  {
    id: "spec_carcass",
    variable: "carcass",
    label: "Carcass",
    roomTypes: ["kitchen", "master_bedroom", "bedroom", "kids_room", "guest_room", "living_room", "dining", "wardrobe", "pooja", "study", "foyer", "bathroom", "balcony", "commercial"],
    choices: [
      { name: "BWP Ply 18mm", descriptionText: "18mm BWP Marine Ply (IS:710)", rateAdjustPercent: 0, rateAdjustPerUnit: 0 },
      { name: "BWR Ply 18mm", descriptionText: "18mm BWR Ply (IS:303)", rateAdjustPercent: -6, rateAdjustPerUnit: 0 },
      { name: "HDHMR 18mm", descriptionText: "18mm Action Tesa HDHMR", rateAdjustPercent: -4, rateAdjustPerUnit: 0 },
      { name: "WPC 18mm", descriptionText: "18mm Waterproof WPC Board", rateAdjustPercent: 12, rateAdjustPerUnit: 0 }
    ]
  },
  {
    id: "spec_shutter",
    variable: "shutter",
    label: "Shutter Finish",
    roomTypes: ["kitchen", "master_bedroom", "bedroom", "kids_room", "guest_room", "living_room", "dining", "wardrobe", "pooja", "study", "foyer", "bathroom", "balcony", "commercial"],
    choices: [
      { name: "1mm Laminate", descriptionText: "1mm Matte/Suede Laminate with 2mm PVC edgeband", rateAdjustPercent: 0, rateAdjustPerUnit: 0 },
      { name: "Acrylic", descriptionText: "1.5mm High-Gloss Acrylic on HDHMR", rateAdjustPercent: 18, rateAdjustPerUnit: 0 },
      { name: "PU Matt", descriptionText: "Duco / PU Matt Spray Finish on HDHMR", rateAdjustPercent: 25, rateAdjustPerUnit: 0 },
      { name: "Veneer + Polish", descriptionText: "4mm Natural Veneer with Matte Melamine Polish", rateAdjustPercent: 22, rateAdjustPerUnit: 0 },
      { name: "Fluted Glass", descriptionText: "Aluminium Slim Profile with Fluted Glass", rateAdjustPercent: 30, rateAdjustPerUnit: 0 }
    ]
  },
  {
    id: "spec_hardware",
    variable: "hardware",
    label: "Hardware",
    roomTypes: ["kitchen", "master_bedroom", "bedroom", "kids_room", "guest_room", "living_room", "dining", "wardrobe", "pooja", "study", "foyer", "bathroom", "commercial"],
    choices: [
      { name: "Sleek Soft-Close", descriptionText: "Sleek brand soft-close hinges and Matrixbox channels", rateAdjustPercent: 0, rateAdjustPerUnit: 0 },
      { name: "Hettich Soft-Close", descriptionText: "Hettich soft-close hinges and channels", rateAdjustPercent: 6, rateAdjustPerUnit: 0 },
      { name: "Hafele Soft-Close", descriptionText: "Hafele soft-close hinges and channels", rateAdjustPercent: 10, rateAdjustPerUnit: 0 },
      { name: "Blum Soft-Close", descriptionText: "Blum Austria soft-close hardware", rateAdjustPercent: 18, rateAdjustPerUnit: 0 },
      { name: "Ebco Standard", descriptionText: "Ebco hydraulic hinges and telescopic channels", rateAdjustPercent: -6, rateAdjustPerUnit: 0 }
    ]
  },
  {
    id: "spec_handles",
    variable: "handles",
    label: "Handles",
    roomTypes: ["kitchen", "wardrobe", "master_bedroom", "bedroom", "kids_room", "guest_room", "living_room", "dining", "study", "foyer", "bathroom"],
    choices: [
      { name: "G-Profile", descriptionText: "Concealed aluminium G-profile handles", rateAdjustPercent: 3, rateAdjustPerUnit: 0 },
      { name: "SS Bar Handles", descriptionText: "Brushed SS 304 bar handles", rateAdjustPercent: 0, rateAdjustPerUnit: 0 },
      { name: "J-Profile", descriptionText: "Integrated J-profile handleless groove", rateAdjustPercent: 5, rateAdjustPerUnit: 0 },
      { name: "Push-to-Open", descriptionText: "Hettich magnetic push-to-open mechanism", rateAdjustPercent: 4, rateAdjustPerUnit: 0 }
    ]
  },
  {
    id: "spec_countertop",
    variable: "countertop",
    label: "Countertop",
    roomTypes: ["kitchen", "bathroom", "balcony"],
    choices: [
      { name: "Black Granite", descriptionText: "18mm Jet Black Granite with bullnose edge", rateAdjustPercent: 0, rateAdjustPerUnit: 0 },
      { name: "Kalinga Quartz", descriptionText: "20mm Kalinga Engineered Quartz", rateAdjustPercent: 35, rateAdjustPerUnit: 0 },
      { name: "Caesarstone Quartz", descriptionText: "20mm Caesarstone Premium Quartz", rateAdjustPercent: 65, rateAdjustPerUnit: 0 }
    ]
  },
  {
    id: "spec_lighting",
    variable: "lighting",
    label: "Lighting",
    roomTypes: ["kitchen", "living_room", "dining", "wardrobe", "pooja", "false_ceiling", "electrical"],
    choices: [
      { name: "Warm White LED", descriptionText: "3000K Warm White aluminium profile LED", rateAdjustPercent: 0, rateAdjustPerUnit: 0 },
      { name: "Natural White LED", descriptionText: "4000K Natural White profile LED", rateAdjustPercent: 0, rateAdjustPerUnit: 0 },
      { name: "Sensor LED", descriptionText: "Motion-sensor 3000K cabinet LED strip", rateAdjustPercent: 12, rateAdjustPerUnit: 0 }
    ]
  }
];

export const SEED_CATALOG = [
  // Mak Tech Kitchen — Real Sleek Brand & Civil Items (from ROHIT SIR new.xlsx)
  { id: "mt_matrixbox", category: "Hardware", roomTypes: ["kitchen"], title: "Matrixbox Premium Soft Close (550mm, 35Kg)", unit: "nos", defaultRate: 6240, costRate: 0, tier: "modular", sortOrder: 1, descriptionTemplate: "- Sleek Matrixbox Premium soft-close drawer\n- Metallic / Anthracite finish, 35 kg capacity\n- Nominal length 550 mm" },
  { id: "mt_ply_frame", category: "Woodwork", roomTypes: ["kitchen"], title: "Tandem Box Base, Back & Kitchen Vertical Ply Frame", unit: "sqft", defaultRate: 326, costRate: 0, tier: "both", sortOrder: 2, descriptionTemplate: "- Carcass: {carcass} (IS:710 Marine Ply)\n- Both side 1mm laminate finish\n- Precision edge-banded panels" },
  { id: "mt_hinge", category: "Hardware", roomTypes: ["kitchen", "wardrobe"], title: "Hinge Full Overlay Plated 48/6mm", unit: "nos", defaultRate: 320, costRate: 0, tier: "both", sortOrder: 3, descriptionTemplate: "- {hardware} full overlay plated hinge (48/6 mm)\n- Includes 1 hinge + 1 mounting plate" },
  { id: "mt_shutter", category: "Woodwork", roomTypes: ["kitchen"], title: "Kitchen Shutter with 1mm Laminate", unit: "sqft", defaultRate: 1020, costRate: 0, tier: "both", sortOrder: 4, descriptionTemplate: "- Base: {carcass}\n- Finish: {shutter}\n- 2mm matching PVC edge banding" },
  { id: "mt_top_cab", category: "Woodwork", roomTypes: ["kitchen"], title: "Top Cabinet", unit: "sqft", defaultRate: 1450, costRate: 0, tier: "both", sortOrder: 5, descriptionTemplate: "- Carcass: {carcass} with inner laminate\n- Shutter: {shutter}\n- Hardware: {hardware}" },
  { id: "mt_profile_door", category: "Woodwork", roomTypes: ["kitchen", "dining"], title: "Profile Glass Door", unit: "nos", defaultRate: 3500, costRate: 0, tier: "modular", sortOrder: 6, descriptionTemplate: "- Slim aluminium profile frame shutter\n- Toughened / fluted glass insert\n- Soft-close profile hinges included" },
  { id: "mt_loft_door", category: "Woodwork", roomTypes: ["kitchen", "wardrobe"], title: "Loft Frame Door", unit: "sqft", defaultRate: 1150, costRate: 0, tier: "both", sortOrder: 7, descriptionTemplate: "- Framing: {carcass}\n- Shutter: {shutter}\n- Hardware: {hardware}" },
  { id: "mt_g_handle", category: "Hardware", roomTypes: ["kitchen", "wardrobe"], title: "Handle G-Section", unit: "nos", defaultRate: 1400, costRate: 0, tier: "both", sortOrder: 8, descriptionTemplate: "- {handles} aluminium G-section profile\n- Anodized scratch-resistant finish" },
  { id: "mt_pantry", category: "Woodwork", roomTypes: ["kitchen"], title: "Pantry Unit", unit: "sqft", defaultRate: 1550, costRate: 0, tier: "modular", sortOrder: 9, descriptionTemplate: "- Carcass: {carcass}, full height storage\n- Shutter: {shutter}\n- Hardware: {hardware}" },
  { id: "mt_wicker", category: "Accessories", roomTypes: ["kitchen"], title: "Wicker Basket", unit: "nos", defaultRate: 4500, costRate: 0, tier: "modular", sortOrder: 10, descriptionTemplate: "- Ventilated cane/wicker vegetable basket\n- Mounted on telescopic side channels" },
  { id: "mt_granite_plat", category: "Civil", roomTypes: ["civil", "kitchen"], title: "New Granite Platform Installation", unit: "lumpsum", defaultRate: 21500, costRate: 0, tier: "both", sortOrder: 11, descriptionTemplate: "- {countertop} platform construction\n- Includes level alignment, hob & sink cutouts" },
  { id: "mt_demo_plat", category: "Civil", roomTypes: ["civil", "kitchen"], title: "Old Platform Demolition", unit: "lumpsum", defaultRate: 4500, costRate: 0, tier: "both", sortOrder: 12, descriptionTemplate: "- Controlled dismantling of existing kitchen platform\n- Debris bagging and removal" },
  { id: "mt_balc_sink", category: "Civil", roomTypes: ["civil", "balcony", "kitchen"], title: "Balcony Sink Platform", unit: "lumpsum", defaultRate: 20500, costRate: 0, tier: "both", sortOrder: 13, descriptionTemplate: "- Granite utility sink platform in balcony\n- Waterproof masonry base and sink cutout" },
  { id: "mt_gift_chimney", category: "Free Gifts", roomTypes: ["kitchen", "custom"], title: "Chimney (Complimentary)", unit: "nos", defaultRate: 25000, costRate: 0, tier: "both", sortOrder: 14, descriptionTemplate: "- Complimentary kitchen chimney worth ₹25,000\n- Standard wall-mount installation" },
  { id: "mt_gift_cutlery", category: "Free Gifts", roomTypes: ["kitchen", "custom"], title: "Cutlery Tray Drawer Silver Grey (PVC)", unit: "nos", defaultRate: 2250, costRate: 0, tier: "both", sortOrder: 15, descriptionTemplate: "- Silver grey PVC modular cutlery tray\n- Washable multi-compartment organizer" },
  { id: "mt_gift_rack", category: "Free Gifts", roomTypes: ["kitchen", "custom"], title: "Thali Rack and Cup Rack", unit: "nos", defaultRate: 500, costRate: 0, tier: "both", sortOrder: 16, descriptionTemplate: "- SS thali and cup organizer rack\n- Fits standard base basket" },
  { id: "mt_gift_3d", category: "Free Gifts", roomTypes: ["kitchen", "custom"], title: "3D Design for Kitchen (Free)", unit: "lumpsum", defaultRate: 0, costRate: 0, tier: "both", sortOrder: 17, descriptionTemplate: "- Custom 3D layout and elevation renders\n- Complimentary with confirmed order" },

  // Kitchen (General)
  { id: "k_base", category: "Woodwork", roomTypes: ["kitchen"], title: "Kitchen Base Unit", unit: "sqft", defaultRate: 1850, tier: "both", sortOrder: 10, descriptionTemplate: "- Carcass: {carcass}, 0.8mm inner laminate\n- Shutter: {shutter}\n- Hardware: {hardware}\n- Handles: {handles}\n- Excludes countertop and appliances" },
  { id: "k_wall", category: "Woodwork", roomTypes: ["kitchen"], title: "Kitchen Wall Unit", unit: "sqft", defaultRate: 1750, tier: "both", sortOrder: 20, descriptionTemplate: "- Carcass: {carcass}, 0.8mm white laminate inside\n- Shutter: {shutter}\n- Hardware: {hardware}\n- Handles: {handles}" },
  { id: "k_loft", category: "Woodwork", roomTypes: ["kitchen"], title: "Kitchen Loft Unit", unit: "sqft", defaultRate: 1350, tier: "both", sortOrder: 30, descriptionTemplate: "- Carcass: {carcass} framing with inner laminate\n- Shutter: {shutter}\n- Hardware: {hardware}\n- Matching filler strips included" },
  { id: "k_tall", category: "Woodwork", roomTypes: ["kitchen"], title: "Tall Pantry / Appliance Unit", unit: "sqft", defaultRate: 2150, tier: "modular", sortOrder: 40, descriptionTemplate: "- Carcass: {carcass}, 600mm deep\n- Shutter: {shutter}\n- Oven/microwave cutout as per appliance specs\n- Hardware: {hardware}" },
  { id: "k_tandem", category: "Accessories", roomTypes: ["kitchen"], title: "Tandem Drawer Basket", unit: "nos", defaultRate: 5800, tier: "modular", sortOrder: 50, descriptionTemplate: "- {hardware} InnoTech/slim tandem box\n- Load capacity 40 kg soft-close\n- Matching front fascia included" },
  { id: "k_cutlery", category: "Accessories", roomTypes: ["kitchen"], title: "PVC / SS Cutlery Tray", unit: "nos", defaultRate: 2200, tier: "modular", sortOrder: 60, descriptionTemplate: "- Modular multi-compartment cutlery organizer\n- Sized to 600mm/900mm top drawer\n- Washable food-grade finish" },
  { id: "k_bottle", category: "Accessories", roomTypes: ["kitchen"], title: "Bottle Pull-Out (150mm)", unit: "nos", defaultRate: 6500, tier: "modular", sortOrder: 70, descriptionTemplate: "- 2-tier SS 304 wire/sheet pull-out\n- {hardware} soft-close runner\n- Matching front shutter included" },
  { id: "k_rolling", category: "Accessories", roomTypes: ["kitchen"], title: "Rolling Shutter / Appliance Garage", unit: "nos", defaultRate: 16500, tier: "modular", sortOrder: 80, descriptionTemplate: "- Rehau/Hafele metallic/glass tambour shutter\n- Countertop-resting appliance bay\n- Includes 2 internal power cutouts" },
  { id: "k_corner", category: "Accessories", roomTypes: ["kitchen"], title: "Magic Corner / LeMans Unit", unit: "nos", defaultRate: 22000, tier: "modular", sortOrder: 90, descriptionTemplate: "- Heavy-duty swing-out corner baskets\n- {hardware} soft-close mechanism\n- Anti-slip mat on all trays" },
  { id: "k_counter", category: "Stone", roomTypes: ["kitchen"], title: "Kitchen Countertop", unit: "sqft", defaultRate: 550, tier: "both", sortOrder: 100, descriptionTemplate: "- Material: {countertop}\n- Double-nosing front edge polish\n- Includes hob and sink cutouts" },
  { id: "k_backsplash", category: "Stone", roomTypes: ["kitchen"], title: "Kitchen Dado / Backsplash", unit: "sqft", defaultRate: 280, tier: "both", sortOrder: 110, descriptionTemplate: "- Ceramic/vitrified dado tiles or quartz cladding\n- Epoxy grouting and level alignment\n- Covers 2ft height above countertop" },
  { id: "k_profile_led", category: "Lighting", roomTypes: ["kitchen"], title: "Under-Cabinet Profile LED", unit: "rft", defaultRate: 450, tier: "both", sortOrder: 120, descriptionTemplate: "- {lighting} recessed in aluminium channel\n- Milky diffuser with concealed driver\n- Wired to existing kitchen switch" },

  // Wardrobe & Bedrooms
  { id: "w_hinged", category: "Woodwork", roomTypes: ["wardrobe", "master_bedroom", "bedroom", "kids_room", "guest_room"], title: "Hinged Wardrobe", unit: "sqft", defaultRate: 1750, tier: "both", sortOrder: 130, descriptionTemplate: "- Carcass: {carcass}, 0.8mm inner laminate\n- Shutter: {shutter}\n- Hardware: {hardware}\n- Includes 2 drawers, SS hanging rod, shelves" },
  { id: "w_sliding", category: "Woodwork", roomTypes: ["wardrobe", "master_bedroom", "bedroom"], title: "Sliding Wardrobe", unit: "sqft", defaultRate: 1950, tier: "modular", sortOrder: 140, descriptionTemplate: "- Carcass: {carcass}, 600mm deep\n- Shutter: {shutter}\n- Hettich TopLine / Hafele soft-close sliding track\n- Includes 2 drawers, hanging rod, shelves" },
  { id: "w_loft", category: "Woodwork", roomTypes: ["wardrobe", "master_bedroom", "bedroom", "kids_room", "guest_room"], title: "Wardrobe Loft", unit: "sqft", defaultRate: 1300, tier: "both", sortOrder: 150, descriptionTemplate: "- Carcass: {carcass} with inner laminate\n- Shutter: {shutter}\n- Hardware: {hardware}\n- Flush alignment with wardrobe shutters" },
  { id: "b_bed_king", category: "Woodwork", roomTypes: ["master_bedroom", "bedroom", "guest_room"], title: "King Bed with Hydraulic Storage", unit: "nos", defaultRate: 52000, tier: "both", sortOrder: 160, descriptionTemplate: "- Structure: {carcass} box frame (6ft x 6.5ft)\n- Finish: {shutter} with upholstered headboard\n- Heavy-duty 150 kg hydraulic lift pistons\n- Excludes mattress" },
  { id: "b_bed_single", category: "Woodwork", roomTypes: ["kids_room", "guest_room"], title: "Single / Bunk Bed with Drawers", unit: "nos", defaultRate: 34000, tier: "both", sortOrder: 170, descriptionTemplate: "- Structure: {carcass} frame (3.5ft x 6.5ft)\n- Finish: {shutter}\n- 2 bottom roll-out storage drawers\n- Excludes mattress" },
  { id: "b_sidetable", category: "Woodwork", roomTypes: ["master_bedroom", "bedroom", "kids_room", "guest_room"], title: "Bedside Table (2 Drawers)", unit: "nos", defaultRate: 8500, tier: "both", sortOrder: 180, descriptionTemplate: "- Carcass: {carcass}\n- Finish: {shutter}\n- Hardware: {hardware} soft-close channels" },
  { id: "b_dresser", category: "Woodwork", roomTypes: ["master_bedroom", "bedroom"], title: "Dressing Unit with Mirror", unit: "sqft", defaultRate: 1650, tier: "both", sortOrder: 190, descriptionTemplate: "- Carcass: {carcass} with 2 storage drawers\n- 5mm Saint-Gobain backlit mirror\n- Finish: {shutter}" },

  // Living, Dining, Pooja, Study, Foyer
  { id: "l_tv_unit", category: "Woodwork", roomTypes: ["living_room", "master_bedroom"], title: "TV Console & Wall Paneling", unit: "sqft", defaultRate: 1650, tier: "both", sortOrder: 200, descriptionTemplate: "- Base console in {carcass} with {shutter}\n- Back panel with fluted/laminate highlight\n- Concealed cable routing and {lighting}" },
  { id: "d_crockery", category: "Woodwork", roomTypes: ["dining", "living_room"], title: "Crockery / Bar Unit", unit: "sqft", defaultRate: 1850, tier: "both", sortOrder: 210, descriptionTemplate: "- Base storage in {carcass} with {shutter}\n- Upper glass display with toughened glass shelves\n- Hardware: {hardware}, {lighting} inside" },
  { id: "p_mandir", category: "Woodwork", roomTypes: ["pooja"], title: "Pooja / Mandir Unit", unit: "sqft", defaultRate: 1950, tier: "both", sortOrder: 220, descriptionTemplate: "- Base drawers in {carcass} with {shutter}\n- CNC-cut Corian/MDF backlit jali panel\n- {lighting} concealed warm strip" },
  { id: "s_desk", category: "Woodwork", roomTypes: ["study", "kids_room", "commercial"], title: "Study Desk with Overhead Shelf", unit: "sqft", defaultRate: 1650, tier: "both", sortOrder: 230, descriptionTemplate: "- 25mm tabletop in {carcass} with {shutter}\n- 2 soft-close drawers and cable grommet\n- Wall-mounted book shelf included" },
  { id: "f_shoe", category: "Woodwork", roomTypes: ["foyer"], title: "Foyer Shoe Rack with Seating", unit: "sqft", defaultRate: 1600, tier: "both", sortOrder: 240, descriptionTemplate: "- Carcass: {carcass} with louvered/ventilated shutters\n- Finish: {shutter}, {hardware}\n- Cushioned bench top (40 density foam)" },

  // Bathroom & Balcony
  { id: "ba_vanity", category: "Woodwork", roomTypes: ["bathroom"], title: "Bathroom Vanity Unit", unit: "sqft", defaultRate: 2100, tier: "both", sortOrder: 250, descriptionTemplate: "- Waterproof WPC / {carcass} carcass\n- Shutter: {shutter}, {hardware}\n- Excludes basin and faucet" },
  { id: "ba_mirror", category: "Woodwork", roomTypes: ["bathroom"], title: "LED Mirror Cabinet", unit: "sqft", defaultRate: 1750, tier: "both", sortOrder: 260, descriptionTemplate: "- Waterproof WPC box with internal shelves\n- 5mm Saint-Gobain mirror front\n- Touch sensor LED strip included" },
  { id: "bl_utility", category: "Woodwork", roomTypes: ["balcony"], title: "Utility / Washing Machine Storage", unit: "sqft", defaultRate: 1750, tier: "both", sortOrder: 270, descriptionTemplate: "- Waterproof WPC / {carcass} framing\n- Shutter: {shutter} with moisture-sealed edges\n- Countertop cutout for washing machine" },

  // Ceiling, Walls, Flooring, Electrical, Civil, Loose, Curtains, Commercial
  { id: "fc_gypsum", category: "Ceiling", roomTypes: ["false_ceiling", "living_room", "master_bedroom", "bedroom", "dining", "commercial"], title: "Gypsum False Ceiling", unit: "sqft", defaultRate: 115, tier: "both", sortOrder: 280, descriptionTemplate: "- 12.5mm Saint-Gobain Gyproc board\n- GI perimeter channels and suspension grid\n- Includes cove recess and joint putty finish" },
  { id: "wp_paint", category: "Painting", roomTypes: ["wall_paneling", "living_room", "master_bedroom", "bedroom"], title: "Interior Royale Emulsion Painting", unit: "sqft", defaultRate: 38, tier: "both", sortOrder: 290, descriptionTemplate: "- 2 coats Birla putty + 1 coat primer\n- 2 coats Asian Paints Royale Luxury Emulsion\n- Masking and floor protection included" },
  { id: "wp_fluted", category: "Wall Finish", roomTypes: ["wall_paneling", "living_room", "master_bedroom", "foyer"], title: "Charcoal / WPC Fluted Wall Panel", unit: "sqft", defaultRate: 380, tier: "both", sortOrder: 300, descriptionTemplate: "- 12mm WPC / charcoal fluted louvers\n- Mounted on 6mm ply backing with adhesive\n- Matching edge trims included" },
  { id: "fl_wooden", category: "Flooring", roomTypes: ["flooring", "master_bedroom", "bedroom", "living_room"], title: "Laminated Wooden Flooring (8mm)", unit: "sqft", defaultRate: 195, tier: "both", sortOrder: 310, descriptionTemplate: "- 8mm AC4 grade interlocking laminate planks\n- 2mm EPE foam underlayment sheet\n- Matching skirting and T-profiles included" },
  { id: "el_points", category: "Electrical", roomTypes: ["electrical", "false_ceiling", "kitchen", "living_room"], title: "Concealed Light / Socket Point", unit: "nos", defaultRate: 950, tier: "both", sortOrder: 320, descriptionTemplate: "- Finolex / Polycab FR copper wiring\n- Legrand / Schneider modular switch & plate\n- Wall chasing and plaster patching included" },
  { id: "cv_demolish", category: "Civil", roomTypes: ["civil", "kitchen", "bathroom"], title: "Tile / Counter Breaking & Debris Removal", unit: "lumpsum", defaultRate: 12000, tier: "both", sortOrder: 330, descriptionTemplate: "- Controlled dismantling of existing counter/tiles\n- Debris bagging and society-approved disposal\n- Site swept clean for next trade" },
  { id: "lf_sofa", category: "Loose Furniture", roomTypes: ["loose_furniture", "living_room"], title: "3-Seater Custom Fabric Sofa", unit: "nos", defaultRate: 48000, tier: "both", sortOrder: 340, descriptionTemplate: "- Seasoned teak / sal wood internal frame\n- 40-density Sleepwell foam seating\n- Stain-resistant upholstery fabric" },
  { id: "cb_curtains", category: "Soft Furnishings", roomTypes: ["curtains", "living_room", "master_bedroom", "bedroom"], title: "Sheer + Blackout Curtains with Track", unit: "rft", defaultRate: 1150, tier: "both", sortOrder: 350, descriptionTemplate: "- Double-channel silent aluminium track\n- 100% blackout main + linen sheer fabric\n- Pleated stitching and installation included" },
  { id: "cm_workstation", category: "Commercial", roomTypes: ["commercial"], title: "Modular Office Workstation (Per Seat)", unit: "nos", defaultRate: 16500, tier: "modular", sortOrder: 360, descriptionTemplate: "- 25mm pre-lam MDF top (1200 x 600mm)\n- Powder-coated MS leg frame & modesty panel\n- Raceways and 3-drawer mobile pedestal" }
];

export const SEED_PACKAGES = [
  {
    id: "pkg_maktech_sleek_kitchen",
    name: "Mak Tech Sleek Modular Kitchen",
    roomType: "kitchen",
    items: [
      { catalogId: "mt_matrixbox", nos: 5 },
      { catalogId: "mt_ply_frame", dims: { length: 82, height: 1 }, nos: 1 },
      { catalogId: "mt_hinge", nos: 38 },
      { catalogId: "mt_shutter", dims: { length: 44.5, height: 1 }, nos: 1 },
      { catalogId: "mt_top_cab", dims: { length: 40, height: 1 }, nos: 1 },
      { catalogId: "mt_profile_door", nos: 2 },
      { catalogId: "mt_loft_door", dims: { length: 35.5, height: 1 }, nos: 1 },
      { catalogId: "mt_g_handle", nos: 2 },
      { catalogId: "mt_pantry", dims: { length: 14, height: 1 }, nos: 1 },
      { catalogId: "mt_wicker", nos: 2 }
    ]
  },
  {
    id: "pkg_kitchen_modular",
    name: "Standard Modular Kitchen (L-Shape)",
    roomType: "kitchen",
    items: [
      { catalogId: "k_base", dims: { length: 14, height: 2.75 }, nos: 1 },
      { catalogId: "k_wall", dims: { length: 10, height: 2 }, nos: 1 },
      { catalogId: "k_loft", dims: { length: 14, height: 2 }, nos: 1 },
      { catalogId: "k_tandem", nos: 4 },
      { catalogId: "k_cutlery", nos: 1 },
      { catalogId: "k_bottle", nos: 1 },
      { catalogId: "k_counter", dims: { length: 14, height: 2 }, nos: 1 },
      { catalogId: "k_profile_led", dims: { length: 10, height: 0 }, nos: 1 }
    ]
  },
  {
    id: "pkg_kitchen_basic",
    name: "Basic Semi-Modular Kitchen",
    roomType: "kitchen",
    items: [
      { catalogId: "k_base", dims: { length: 12, height: 2.75 }, nos: 1 },
      { catalogId: "k_wall", dims: { length: 8, height: 2 }, nos: 1 },
      { catalogId: "k_loft", dims: { length: 12, height: 2 }, nos: 1 },
      { catalogId: "k_counter", dims: { length: 12, height: 2 }, nos: 1 }
    ]
  },
  {
    id: "pkg_master_bedroom",
    name: "Master Bedroom Essentials",
    roomType: "master_bedroom",
    items: [
      { catalogId: "w_sliding", dims: { length: 8, height: 7 }, nos: 1 },
      { catalogId: "w_loft", dims: { length: 8, height: 2 }, nos: 1 },
      { catalogId: "b_bed_king", nos: 1 },
      { catalogId: "b_sidetable", nos: 2 },
      { catalogId: "b_dresser", dims: { length: 3, height: 7 }, nos: 1 }
    ]
  },
  {
    id: "pkg_living_tv",
    name: "Living Room TV & Ceiling",
    roomType: "living_room",
    items: [
      { catalogId: "l_tv_unit", dims: { length: 8, height: 6 }, nos: 1 },
      { catalogId: "fc_gypsum", dims: { length: 16, height: 12 }, nos: 1 },
      { catalogId: "wp_fluted", dims: { length: 8, height: 9 }, nos: 1 }
    ]
  }
];

export const SEED_ROOM_TEMPLATES = [
  {
    id: "tpl_kitchen",
    roomType: "kitchen",
    name: "Kitchen Quick Build",
    questions: [
      { label: "Build type", kind: "choice", specVariable: "buildType", choices: ["Modular", "Basic"], defaultValue: "Modular" },
      { label: "Layout", kind: "choice", specVariable: "layout", choices: ["Straight", "L-Shape", "U-Shape", "Parallel", "Island"], defaultValue: "L-Shape" },
      { label: "Base cabinets (sqft)", kind: "dimensions", catalogId: "k_base", unit: "sqft", defaultValue: "14 x 2.75" },
      { label: "Wall cabinets (sqft)", kind: "dimensions", catalogId: "k_wall", unit: "sqft", defaultValue: "10 x 2" },
      { label: "Loft unit (sqft)", kind: "dimensions", catalogId: "k_loft", unit: "sqft", defaultValue: "14 x 2" },
      { label: "Tall pantry unit", kind: "toggle", catalogId: "k_tall", unit: "sqft", defaultValue: false },
      { label: "Tandem baskets", kind: "count", catalogId: "k_tandem", unit: "nos", defaultValue: 4 },
      { label: "Cutlery tray", kind: "count", catalogId: "k_cutlery", unit: "nos", defaultValue: 1 },
      { label: "Bottle pull-out", kind: "count", catalogId: "k_bottle", unit: "nos", defaultValue: 1 },
      { label: "Rolling shutter", kind: "toggle", catalogId: "k_rolling", unit: "nos", defaultValue: false },
      { label: "Corner solution", kind: "toggle", catalogId: "k_corner", unit: "nos", defaultValue: false },
      { label: "Countertop (sqft)", kind: "dimensions", catalogId: "k_counter", unit: "sqft", defaultValue: "14 x 2" },
      { label: "Backsplash / Dado (sqft)", kind: "dimensions", catalogId: "k_backsplash", unit: "sqft", defaultValue: "14 x 2" },
      { label: "Under-cabinet LED (rft)", kind: "dimensions", catalogId: "k_profile_led", unit: "rft", defaultValue: "10" }
    ]
  },
  {
    id: "tpl_master_bedroom",
    roomType: "master_bedroom",
    name: "Master Bedroom Quick Build",
    questions: [
      { label: "Sliding wardrobe (sqft)", kind: "dimensions", catalogId: "w_sliding", unit: "sqft", defaultValue: "8 x 7" },
      { label: "Wardrobe loft (sqft)", kind: "dimensions", catalogId: "w_loft", unit: "sqft", defaultValue: "8 x 2" },
      { label: "King bed with storage", kind: "toggle", catalogId: "b_bed_king", unit: "nos", defaultValue: true },
      { label: "Bedside tables", kind: "count", catalogId: "b_sidetable", unit: "nos", defaultValue: 2 },
      { label: "Dressing unit (sqft)", kind: "dimensions", catalogId: "b_dresser", unit: "sqft", defaultValue: "3 x 7" }
    ]
  },
  {
    id: "tpl_wardrobe",
    roomType: "wardrobe",
    name: "Wardrobe Quick Build",
    questions: [
      { label: "Hinged wardrobe (sqft)", kind: "dimensions", catalogId: "w_hinged", unit: "sqft", defaultValue: "7 x 7" },
      { label: "Sliding wardrobe (sqft)", kind: "dimensions", catalogId: "w_sliding", unit: "sqft", defaultValue: "" },
      { label: "Wardrobe loft (sqft)", kind: "dimensions", catalogId: "w_loft", unit: "sqft", defaultValue: "7 x 2" }
    ]
  },
  {
    id: "tpl_living",
    roomType: "living_room",
    name: "Living / TV Unit Quick Build",
    questions: [
      { label: "TV console & panel (sqft)", kind: "dimensions", catalogId: "l_tv_unit", unit: "sqft", defaultValue: "8 x 6" },
      { label: "Fluted wall panel (sqft)", kind: "dimensions", catalogId: "wp_fluted", unit: "sqft", defaultValue: "8 x 9" },
      { label: "False ceiling (sqft)", kind: "dimensions", catalogId: "fc_gypsum", unit: "sqft", defaultValue: "16 x 12" },
      { label: "Crockery / bar unit", kind: "toggle", catalogId: "d_crockery", unit: "sqft", defaultValue: false }
    ]
  },
  {
    id: "tpl_pooja",
    roomType: "pooja",
    name: "Pooja Unit Quick Build",
    questions: [
      { label: "Pooja / Mandir unit (sqft)", kind: "dimensions", catalogId: "p_mandir", unit: "sqft", defaultValue: "4 x 7" }
    ]
  },
  {
    id: "tpl_study",
    roomType: "study",
    name: "Study Quick Build",
    questions: [
      { label: "Study desk & shelf (sqft)", kind: "dimensions", catalogId: "s_desk", unit: "sqft", defaultValue: "5 x 5" },
      { label: "Hinged storage (sqft)", kind: "dimensions", catalogId: "w_hinged", unit: "sqft", defaultValue: "" }
    ]
  },
  {
    id: "tpl_bathroom",
    roomType: "bathroom",
    name: "Bathroom Vanity Quick Build",
    questions: [
      { label: "Vanity unit (sqft)", kind: "dimensions", catalogId: "ba_vanity", unit: "sqft", defaultValue: "3 x 2.5" },
      { label: "LED mirror cabinet (sqft)", kind: "dimensions", catalogId: "ba_mirror", unit: "sqft", defaultValue: "3 x 2.5" }
    ]
  }
];

export const SEED_CLAUSES = [
  { id: "cl_term_1", kind: "term", text: "Prices are valid for 15 days from the quotation date." },
  { id: "cl_term_2", kind: "term", text: "Final billing is based on actual site measurements after production sign-off." },
  { id: "cl_term_3", kind: "term", text: "Estimated delivery timeline is 35–45 working days after design freeze and advance." },
  { id: "cl_term_4", kind: "term", text: "10-year warranty on BWP plywood and branded hardware against manufacturing defects." },
  { id: "cl_inc_1", kind: "inclusion", text: "Factory-finished modular woodwork with 2mm edge banding" },
  { id: "cl_inc_2", kind: "inclusion", text: "Branded soft-close hardware as specified in room specs" },
  { id: "cl_inc_3", kind: "inclusion", text: "Site installation, alignment, and basic handover cleaning" },
  { id: "cl_exc_1", kind: "exclusion", text: "Civil dismantling, plumbing, and electrical shifting unless itemized" },
  { id: "cl_exc_2", kind: "exclusion", text: "Kitchen appliances (hob, chimney, oven, sink, faucet) unless listed" },
  { id: "cl_exc_3", kind: "exclusion", text: "Deep professional cleaning and society move-in permissions" }
];

async function seedCollectionIdempotent(colName, records) {
  const existing = await listCollection(colName);
  const existingIds = new Set(existing.map((d) => d.id));
  let created = 0;
  let skipped = 0;

  for (const rec of records) {
    if (existingIds.has(rec.id)) {
      skipped += 1;
      continue;
    }
    await saveDocument(colName, rec.id, {
      schemaVersion: SCHEMA_VERSION,
      active: true,
      isOptionalByDefault: false,
      notes: "",
      ...rec
    });
    created += 1;
  }
  return { created, skipped };
}

/**
 * Idempotent seed runner: checks before creating, never overwrites existing items.
 */
export async function runIdempotentSeed() {
  const results = {
    specOptions: await seedCollectionIdempotent("specOptions", SEED_SPEC_OPTIONS),
    catalog: await seedCollectionIdempotent("catalog", SEED_CATALOG),
    roomTemplates: await seedCollectionIdempotent("roomTemplates", SEED_ROOM_TEMPLATES),
    packages: await seedCollectionIdempotent("packages", SEED_PACKAGES),
    clauses: await seedCollectionIdempotent("clauses", SEED_CLAUSES)
  };

  const totalCreated = Object.values(results).reduce((s, r) => s + r.created, 0);
  const totalSkipped = Object.values(results).reduce((s, r) => s + r.skipped, 0);
  return { totalCreated, totalSkipped, details: results };
}
