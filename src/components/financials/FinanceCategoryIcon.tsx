import React from 'react';
import {
  Speaker,
  Utensils,
  Sparkles,
  ShieldCheck,
  Camera,
  Cpu,
  Megaphone,
  Truck,
  Building2,
  Coins,
  BookOpen,
  Shirt,
  Trophy,
  Layers,
  Briefcase,
  Package,
  Palette,
  Compass,
  Ticket,
  Award,
  HeartPulse,
  Landmark,
  Music,
} from 'lucide-react';
import type { FinanceCategoryIconName } from '../../utils/centralFinanceRules';

interface FinanceCategoryIconProps {
  iconName?: FinanceCategoryIconName | string | null;
  className?: string;
}

export const FinanceCategoryIcon: React.FC<FinanceCategoryIconProps> = ({
  iconName,
  className = 'w-4 h-4',
}) => {
  switch (iconName) {
    case 'Speaker':
      return <Speaker className={className} />;
    case 'Utensils':
      return <Utensils className={className} />;
    case 'Sparkles':
      return <Sparkles className={className} />;
    case 'ShieldCheck':
      return <ShieldCheck className={className} />;
    case 'Camera':
      return <Camera className={className} />;
    case 'Cpu':
      return <Cpu className={className} />;
    case 'Megaphone':
      return <Megaphone className={className} />;
    case 'Truck':
      return <Truck className={className} />;
    case 'Building2':
      return <Building2 className={className} />;
    case 'BookOpen':
      return <BookOpen className={className} />;
    case 'Shirt':
      return <Shirt className={className} />;
    case 'Trophy':
      return <Trophy className={className} />;
    case 'Layers':
      return <Layers className={className} />;
    case 'Briefcase':
      return <Briefcase className={className} />;
    case 'Package':
      return <Package className={className} />;
    case 'Palette':
      return <Palette className={className} />;
    case 'Compass':
      return <Compass className={className} />;
    case 'Ticket':
      return <Ticket className={className} />;
    case 'Award':
      return <Award className={className} />;
    case 'HeartPulse':
      return <HeartPulse className={className} />;
    case 'Landmark':
      return <Landmark className={className} />;
    case 'Music':
      return <Music className={className} />;
    case 'Coins':
    default:
      return <Coins className={className} />;
  }
};
