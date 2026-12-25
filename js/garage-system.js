// Garage vehicle roster including the Iron Man Suit (with 3 Aegis-inspired finishes)
import { SUIT_STYLES } from './iron-man-suit.js';

export const GARAGE_VEHICLES = [
  {
    id: 'lambo',
    mode: 'car',
    model: 'sports-car',
    name: 'Apex V12',
    type: 'Exotic Supercar',
    badge: 'NEW · EXOTIC',
    color: 0xe11d48,
    speed: 60,
    accel: 8.6,
    icon: '🏎️'
  },
  {
    id: 'sedan',
    mode: 'car',
    model: 'sedan-car',
    name: 'Street Sedan',
    type: 'Sport Coupe',
    badge: 'NEW · FAST',
    color: 0x3b82f6,
    speed: 46,
    accel: 6.4,
    icon: '🚗'
  },
  {
    id: 'moto',
    mode: 'cyclist',
    model: 'motorcycle',
    name: 'Super Moto',
    type: 'Street Motorcycle',
    badge: 'NEW · MOTO',
    color: 0xf97316,
    speed: 42,
    accel: 9.0,
    icon: '🏍️'
  },
  {
    id: 'taxi',
    mode: 'car',
    model: null,
    name: 'Yellow Cab',
    type: 'Street Sedan',
    badge: 'CLASSIC',
    color: 0xffbe14,
    speed: 36,
    accel: 4.5,
    icon: '🚕'
  },
  {
    id: 'muscle',
    mode: 'car',
    model: 'sedan-car',
    name: 'Titan Armored',
    type: 'Heavy Rammer',
    badge: 'ARMOR',
    color: 0x202630,
    speed: 40,
    accel: 5.8,
    icon: '🚙'
  },
  {
    id: 'bike',
    mode: 'cyclist',
    model: null,
    name: 'Street Cycle',
    type: 'Agile Urban Bike',
    badge: 'AGILE',
    color: 0x16a34a,
    speed: 22,
    accel: 6.5,
    icon: '🚲'
  },
  {
    id: 'jetboat',
    mode: 'boat',
    model: 'yacht',
    name: 'Turbo Jetboat',
    type: 'Luxury Water Yacht',
    badge: 'WATER · FAST',
    color: 0xffffff,
    speed: 36,
    accel: 12.0,
    icon: '🛥️'
  },
  {
    id: 'motorboat',
    mode: 'boat',
    model: 'boat',
    name: 'Wave Cruiser',
    type: 'Harbor Motorboat',
    badge: 'WATER',
    color: 0x0ea5e9,
    speed: 28,
    accel: 9.5,
    icon: '🚤'
  },
  {
    id: 'heli',
    mode: 'helicopter',
    model: null,
    name: 'Tactical Chopper',
    type: 'Air Support',
    badge: 'AIR',
    color: 0x1e293b,
    speed: 56,
    accel: 26,
    icon: '🚁'
  },
  {
    id: 'ironman',
    mode: 'ironman',
    model: null,
    name: 'Iron Man Suit',
    type: 'Mark 85 Flight Armor',
    badge: 'FLY + BLAST',
    color: 0xb80d18,
    speed: 92,
    accel: 44,
    icon: '🤖',
    styles: SUIT_STYLES
  }
];
