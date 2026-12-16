/**
 * Committee Service
 * Manages Organizing Committee members and carousel/grid display settings.
 * Synchronizes with Supabase PostgreSQL tables (`organizing_committee_members`, `organizing_committee_settings`),
 * Supabase Realtime channel, cross-tab BroadcastChannel, and fallback local caching.
 */

import {
  CommitteeDirectoryData,
  CommitteeMember,
  CommitteeSettings,
  OrganizingCommittee,
  OrganizingSubCommittee,
} from '../types';
import { supabase } from './supabase';
import {
  compressStudentPhoto,
  validateStudentImage,
  PhotoUploadResult,
} from './studentPhotoStorageService';

export const COMMITTEE_PHOTOS_BUCKET = 'committee-photos';
export const COMMITTEE_GROUPS_TABLE = 'organizing_committees';
export const COMMITTEE_SUBGROUPS_TABLE = 'organizing_sub_committees';
export const COMMITTEE_MEMBERS_TABLE = 'organizing_committee_members';
export const COMMITTEE_MEMBERS_PUBLIC_VIEW = 'organizing_committee_members_public';
export const COMMITTEE_SETTINGS_TABLE = 'organizing_committee_settings';
export const DEFAULT_PARENT_COMMITTEE_ID = 'ORG-CENTRAL';

export const DEFAULT_COMMITTEES: OrganizingCommittee[] = [
  {
    id: DEFAULT_PARENT_COMMITTEE_ID,
    name: 'Central Organizing Committee',
    nameBn: 'কেন্দ্রীয় পরিচালনা পরিষদ',
    slug: 'central-organizing-committee',
    description: 'Joint organizing leadership by District Police Administration and Senior Alumni for Grand Reunion 2027.',
    descriptionBn: 'জেলা পুলিশ প্রশাসন ও প্রাক্তন শিক্ষার্থীদের সমন্বয়ে গঠিত কেন্দ্রীয় পরিচালনা পরিষদ।',
    order: 1,
    isVisible: true,
    isActive: true,
  },
];

export function extractCommitteePhotoStoragePath(urlOrPath?: string | null): string | null {
  if (!urlOrPath || typeof urlOrPath !== 'string') return null;
  if (!urlOrPath.startsWith('http://') && !urlOrPath.startsWith('https://')) {
    return urlOrPath.trim() || null;
  }
  const marker = `/storage/v1/object/public/${COMMITTEE_PHOTOS_BUCKET}/`;
  const idx = urlOrPath.indexOf(marker);
  if (idx !== -1) {
    return decodeURIComponent(urlOrPath.slice(idx + marker.length).split('?')[0]);
  }
  return null;
}

export function buildCommitteePhotoStoragePath(
  memberIdOrName?: string,
  extension: string = 'webp'
): string {
  const cleanSlug = (memberIdOrName || 'member')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'member';
  const ext = extension.replace(/^\./, '').toLowerCase() || 'webp';
  return `members/${cleanSlug}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
}

const STORAGE_KEY_COMMITTEES = 'plscf_committee_groups_v1';
const STORAGE_KEY_SUBCOMMITTEES = 'plscf_committee_subgroups_v1';
const STORAGE_KEY_MEMBERS = 'plscf_committee_members_v1';
const STORAGE_KEY_SETTINGS = 'plscf_committee_settings_v1';
const DATA_FILE_URL = '/data/committee_members.json';
const BROADCAST_CHANNEL_NAME = 'plscf_committee_sync';

export const DEFAULT_COMMITTEE_SETTINGS: CommitteeSettings = {
  displayMode: 'carousel',
  autoScrollSpeedMs: 3500,
  sectionTitleEn: 'Reunion 2027 Organizing Committee',
  sectionTitleBn: 'পুনর্মিলনী ২০২৭ পরিচালনা পরিষদ',
  sectionSubtitleEn: 'Joint organizing leadership by District Police Administration and Senior Alumni.',
  sectionSubtitleBn: 'জেলা পুলিশ প্রশাসন ও অ্যালামনাই নেতৃবৃন্দের সমন্বয়ে গঠিত পরিচালনা পর্ষদ।',
};

export const DEFAULT_COMMITTEE_MEMBERS: CommitteeMember[] = [
  {
    id: 'COM-01',
    name: 'Dr. M. A. Kashem',
    nameBn: 'ড. এম. এ. কাশেম',
    role: 'Convenor (আহ্বায়ক)',
    roleBn: 'আহ্বায়ক',
    desc: '1974 SSC Batch • Senior Civil Servant',
    descBn: '১৯৭৪ এসএসসি ব্যাচ • সাবেক সচিব',
    batch: '1974',
    img: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=300&auto=format&fit=crop&q=80',
    order: 1,
    isActive: true,
  },
  {
    id: 'COM-02',
    name: 'Superintendent of Police',
    nameBn: 'পুলিশ সুপার, ফরিদপুর',
    role: 'Chief Patron (প্রধান পৃষ্ঠপোষক)',
    roleBn: 'প্রধান পৃষ্ঠপোষক',
    desc: 'Faridpur District Police Administration',
    descBn: 'ফরিদপুর জেলা পুলিশ প্রশাসন',
    batch: 'Administration',
    img: 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=300&auto=format&fit=crop&q=80',
    order: 2,
    isActive: true,
  },
  {
    id: 'COM-03',
    name: 'Prof. Anwara Begum',
    nameBn: 'প্রফেসর আনোয়ার বেগম',
    role: 'Faculty Advisor (উপদেষ্টা)',
    roleBn: 'উপদেষ্টা',
    desc: 'Former Principal, Police Lines College',
    descBn: 'সাবেক অধ্যক্ষ, পুলিশ লাইন্স কলেজ',
    batch: 'Faculty',
    img: 'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=300&auto=format&fit=crop&q=80',
    order: 3,
    isActive: true,
  },
  {
    id: 'COM-04',
    name: 'Md. Shafiqul Alam',
    nameBn: 'মো. শফিকুল আলম',
    role: 'Member Secretary (সদস্য সচিব)',
    roleBn: 'সদস্য সচিব',
    desc: '1988 SSC Batch • Alumni Association',
    descBn: '১৯৮৮ এসএসসি ব্যাচ • অ্যালামনাই অ্যাসোসিয়েশন',
    batch: '1988',
    img: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=300&auto=format&fit=crop&q=80',
    order: 4,
    isActive: true,
  },
  {
    id: 'COM-05',
    name: 'Engr. Kazi Mahbubur Rahman',
    nameBn: 'প্রকৌশলী কাজী মাহবুবুর রহমান',
    role: 'Joint Convenor (যুগ্ম আহ্বায়ক)',
    roleBn: 'যুগ্ম আহ্বায়ক',
    desc: '1982 SSC Batch • Chief Engineer (Rtd.)',
    descBn: '১৯৮২ এসএসসি ব্যাচ • সাবেক প্রধান প্রকৌশলী',
    batch: '1982',
    img: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=300&auto=format&fit=crop&q=80',
    order: 5,
    isActive: true,
  },
  {
    id: 'COM-06',
    name: 'Advocate Farzana Yasmin',
    nameBn: 'অ্যাডভোকেট ফারজানা ইয়াসমিন',
    role: 'Legal & Protocol Advisor (আইন ও প্রটোকল)',
    roleBn: 'আইন ও প্রটোকল বিষয়ক সম্পাদক',
    desc: '1985 SSC Batch • District Bar Association',
    descBn: '১৯৮৫ এসএসসি ব্যাচ • জেলা আইনজীবী সমিতি',
    batch: '1985',
    img: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=300&auto=format&fit=crop&q=80',
    order: 6,
    isActive: true,
  },
  {
    id: 'COM-07',
    name: 'Brigadier General (Rtd.) Shamsul Huda',
    nameBn: 'ব্রিগেডিয়ার জেনারেল (অব.) শামসুল হুদা',
    role: 'Chief Security Advisor (নিরাপত্তা ও শৃঙ্খলা)',
    roleBn: 'নিরাপত্তা ও শৃঙ্খলা সমন্বয়ক',
    desc: '1978 SSC Batch • Veteran Alumni',
    descBn: '১৯৭৮ এসএসসি ব্যাচ • প্রবীণ অ্যালামনাই',
    batch: '1978',
    img: 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=300&auto=format&fit=crop&q=80',
    order: 7,
    isActive: true,
  },
  {
    id: 'COM-08',
    name: 'Dr. Tanveer Ahmed',
    nameBn: 'ডা. তানভীর আহমেদ',
    role: 'Medical & Welfare Secretary (চিকিৎসা ও কল্যাণ)',
    roleBn: 'চিকিৎসা ও কল্যাণ সম্পাদক',
    desc: '1992 SSC Batch • Associate Professor, FMCH',
    descBn: '১৯৯২ এসএসসি ব্যাচ • সহযোগী অধ্যাপক, এফএমসিএইচ',
    batch: '1992',
    img: 'https://images.unsplash.com/photo-1622253692010-333f2da6031d?w=300&auto=format&fit=crop&q=80',
    order: 8,
    isActive: true,
  },
  {
    id: 'COM-09',
    name: 'Syed Nazrul Islam',
    nameBn: 'সৈয়দ নজরুল ইসলাম',
    role: 'Finance Secretary (অর্থ ও হিসাব সম্পাদক)',
    roleBn: 'অর্থ ও হিসাব সম্পাদক',
    desc: '1989 SSC Batch • Head of Treasury, Bank',
    descBn: '১৯৮৯ এসএসসি ব্যাচ • বিভাগীয় প্রধান, কমার্শিয়াল ব্যাংক',
    batch: '1989',
    img: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=300&auto=format&fit=crop&q=80',
    order: 9,
    isActive: true,
  },
  {
    id: 'COM-10',
    name: 'Nasreen Akter Banu',
    nameBn: 'নাসরিন আক্তার বানু',
    role: 'Cultural Secretary (সাংস্কৃতিক ও সংবর্ধনা)',
    roleBn: 'সাংস্কৃতিক ও সংবর্ধনা সম্পাদক',
    desc: '1994 SSC Batch • Cultural Activist & Educator',
    descBn: '১৯৯৪ এসএসসি ব্যাচ • সংস্কৃতিসেবী ও শিক্ষক',
    batch: '1994',
    img: 'https://images.unsplash.com/photo-1567532939604-b6b5b0db2604?w=300&auto=format&fit=crop&q=80',
    order: 10,
    isActive: true,
  },
  {
    id: 'COM-11',
    name: 'Mirza Golam Rabbani',
    nameBn: 'মির্জা গোলাম রব্বানী',
    role: 'IT & Registration Lead (নিবন্ধন ও প্রযুক্তি)',
    roleBn: 'নিবন্ধন ও প্রযুক্তি সমন্বয়ক',
    desc: '2002 SSC Batch • Enterprise Software Architect',
    descBn: '২০০২ এসএসসি ব্যাচ • এন্টারপ্রাইজ সফটওয়্যার স্থপতি',
    batch: '2002',
    img: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=300&auto=format&fit=crop&q=80',
    order: 11,
    isActive: true,
  },
  {
    id: 'COM-12',
    name: 'Tahmina Sultana',
    nameBn: 'তাহমিনা সুলতানা',
    role: 'Souvenir & Publication (স্মরণিকা ও প্রকাশনা)',
    roleBn: 'স্মরণিকা ও প্রকাশনা সম্পাদক',
    desc: '1996 SSC Batch • Senior Journalist & Writer',
    descBn: '১৯৯৬ এসএসসি ব্যাচ • জ্যেষ্ঠ সাংবাদিক ও লেখক',
    batch: '1996',
    img: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=300&auto=format&fit=crop&q=80',
    order: 12,
    isActive: true,
  },
  {
    id: 'COM-13',
    name: 'Kamrul Hasan Jewel',
    nameBn: 'কামরুল হাসান জুয়েল',
    role: 'Food & Catering Lead (খাদ্য ও আপ্যায়ন)',
    roleBn: 'খাদ্য ও আপ্যায়ন সম্পাদক',
    desc: '1998 SSC Batch • Hospitality Entrepreneur',
    descBn: '১৯৯৮ এসএসসি ব্যাচ • আতিথেয়তা উদ্যোক্তা',
    batch: '1998',
    img: 'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=300&auto=format&fit=crop&q=80',
    order: 13,
    isActive: true,
  },
  {
    id: 'COM-14',
    name: 'Asaduzzaman Ripon',
    nameBn: 'আসাদুজ্জামান রিপন',
    role: 'Logistics & Venue (লজিস্টিকস ও ভেন্যু)',
    roleBn: 'লজিস্টিকস ও ভেন্যু সম্পাদক',
    desc: '1995 SSC Batch • Event Management Specialist',
    descBn: '১৯৯৫ এসএসসি ব্যাচ • ইভেন্ট ম্যানেজমেন্ট বিশেষজ্ঞ',
    batch: '1995',
    img: 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=300&auto=format&fit=crop&q=80',
    order: 14,
    isActive: true,
  },
  {
    id: 'COM-15',
    name: 'Rezaul Karim Babul',
    nameBn: 'রেজাউল করিম বাবুল',
    role: 'Public Relations & Media (জনসংযোগ ও গণমাধ্যম)',
    roleBn: 'জনসংযোগ ও গণমাধ্যম সমন্বয়ক',
    desc: '1991 SSC Batch • Senior News Editor',
    descBn: '১৯৯১ এসএসসি ব্যাচ • জ্যেষ্ঠ বার্তা সম্পাদক',
    batch: '1991',
    img: 'https://images.unsplash.com/photo-1501196354995-cbb51c65aaea?w=300&auto=format&fit=crop&q=80',
    order: 15,
    isActive: true,
  },
  {
    id: 'COM-16',
    name: 'Mahmudul Hasan Shuvo',
    nameBn: 'মাহমুদুল হাসান শুভ',
    role: 'Youth & Volunteers Lead (যুব ও স্বেচ্ছাসেবক)',
    roleBn: 'যুব ও স্বেচ্ছাসেবক সমন্বয়ক',
    desc: '2012 SSC Batch • Alumni Volunteer Brigade Lead',
    descBn: '২০১২ এসএসসি ব্যাচ • অ্যালামনাই স্বেচ্ছাসেবী দলনেতা',
    batch: '2012',
    img: 'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=300&auto=format&fit=crop&q=80',
    order: 16,
    isActive: true,
  },
];

// Helper: Convert OrganizingCommittee to database row
export function committeeToRow(c: OrganizingCommittee): Record<string, any> {
  return {
    id: c.id,
    name: c.name,
    name_bn: c.nameBn || null,
    slug: c.slug || null,
    description: c.description || '',
    description_bn: c.descriptionBn || null,
    display_order: c.order !== undefined ? c.order : 1,
    is_visible: c.isVisible !== false,
    is_active: c.isActive !== false,
    updated_at: new Date().toISOString(),
  };
}

// Helper: Convert database row to OrganizingCommittee
export function rowToCommittee(r: Record<string, any>): OrganizingCommittee {
  return {
    id: String(r.id),
    name: String(r.name || ''),
    nameBn: r.name_bn ? String(r.name_bn) : undefined,
    slug: r.slug ? String(r.slug) : undefined,
    description: String(r.description || ''),
    descriptionBn: r.description_bn ? String(r.description_bn) : undefined,
    order: Number(r.display_order ?? 1),
    isVisible: r.is_visible !== false,
    isActive: r.is_active !== false,
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
  };
}

// Helper: Convert OrganizingSubCommittee to database row
export function subCommitteeToRow(sc: OrganizingSubCommittee): Record<string, any> {
  return {
    id: sc.id,
    committee_id: sc.committeeId,
    name: sc.name,
    name_bn: sc.nameBn || null,
    description: sc.description || '',
    description_bn: sc.descriptionBn || null,
    display_order: sc.order !== undefined ? sc.order : 1,
    is_visible: sc.isVisible !== false,
    is_active: sc.isActive !== false,
    updated_at: new Date().toISOString(),
  };
}

// Helper: Convert database row to OrganizingSubCommittee
export function rowToSubCommittee(r: Record<string, any>): OrganizingSubCommittee {
  return {
    id: String(r.id),
    committeeId: String(r.committee_id || DEFAULT_PARENT_COMMITTEE_ID),
    name: String(r.name || ''),
    nameBn: r.name_bn ? String(r.name_bn) : undefined,
    description: String(r.description || ''),
    descriptionBn: r.description_bn ? String(r.description_bn) : undefined,
    order: Number(r.display_order ?? 1),
    isVisible: r.is_visible !== false,
    isActive: r.is_active !== false,
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
  };
}

// Helper: Convert CommitteeMember to database row
export function memberToRow(m: CommitteeMember): Record<string, any> {
  const roleVal = m.role || m.designation || 'Member';
  const descVal = m.desc || m.responsibility || '';
  return {
    id: m.id,
    committee_id: m.committeeId || DEFAULT_PARENT_COMMITTEE_ID,
    sub_committee_id: m.subCommitteeId || null,
    name: m.name,
    name_bn: m.nameBn || null,
    role: roleVal,
    role_bn: m.roleBn || null,
    designation: m.designation || roleVal,
    description: descVal,
    description_bn: m.descBn || null,
    responsibility: m.responsibility || descVal,
    responsibility_bn: m.responsibilityBn || null,
    batch: m.batch || null,
    year: m.year || null,
    image_url: m.img || '',
    photo_storage_path: m.photoStoragePath || extractCommitteePhotoStoragePath(m.img) || null,
    display_order: m.order !== undefined ? m.order : 1,
    phone: m.phone || null,
    email: m.email || null,
    is_active: m.isActive !== false,
    is_featured: m.isFeatured === true,
    is_visible: m.isVisible !== false,
    updated_at: new Date().toISOString(),
  };
}

// Helper: Convert database row to CommitteeMember (optionally omitting PII for public view)
export function rowToMember(r: Record<string, any>, includePrivate = true): CommitteeMember {
  return {
    id: String(r.id),
    committeeId: r.committee_id ? String(r.committee_id) : DEFAULT_PARENT_COMMITTEE_ID,
    subCommitteeId: r.sub_committee_id ? String(r.sub_committee_id) : undefined,
    name: String(r.name || ''),
    nameBn: r.name_bn ? String(r.name_bn) : undefined,
    role: String(r.role || r.designation || ''),
    roleBn: r.role_bn ? String(r.role_bn) : undefined,
    designation: r.designation ? String(r.designation) : String(r.role || ''),
    desc: String(r.description || r.responsibility || ''),
    descBn: r.description_bn ? String(r.description_bn) : undefined,
    responsibility: r.responsibility ? String(r.responsibility) : String(r.description || ''),
    responsibilityBn: r.responsibility_bn ? String(r.responsibility_bn) : undefined,
    batch: r.batch ? String(r.batch) : undefined,
    year: r.year ? String(r.year) : undefined,
    img: String(r.image_url || ''),
    photoStoragePath: r.photo_storage_path ? String(r.photo_storage_path) : undefined,
    order: Number(r.display_order ?? 1),
    phone: includePrivate && r.phone ? String(r.phone) : undefined,
    email: includePrivate && r.email ? String(r.email) : undefined,
    isActive: r.is_active !== false,
    isFeatured: r.is_featured === true,
    isVisible: r.is_visible !== false,
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
  };
}

// Helper: Convert settings to database row
export function settingsToRow(s: CommitteeSettings): Record<string, any> {
  return {
    id: 'singleton',
    display_mode: s.displayMode || 'carousel',
    auto_scroll_speed_ms: s.autoScrollSpeedMs || 3500,
    section_title_en: s.sectionTitleEn || DEFAULT_COMMITTEE_SETTINGS.sectionTitleEn,
    section_title_bn: s.sectionTitleBn || DEFAULT_COMMITTEE_SETTINGS.sectionTitleBn,
    section_subtitle_en: s.sectionSubtitleEn || DEFAULT_COMMITTEE_SETTINGS.sectionSubtitleEn,
    section_subtitle_bn: s.sectionSubtitleBn || DEFAULT_COMMITTEE_SETTINGS.sectionSubtitleBn,
    updated_at: new Date().toISOString(),
  };
}

// Helper: Convert database row to settings
export function rowToSettings(r: Record<string, any>): CommitteeSettings {
  return {
    displayMode: (r.display_mode === 'grid' ? 'grid' : 'carousel') as 'carousel' | 'grid',
    autoScrollSpeedMs: Number(r.auto_scroll_speed_ms || 3500),
    sectionTitleEn: String(r.section_title_en || DEFAULT_COMMITTEE_SETTINGS.sectionTitleEn),
    sectionTitleBn: String(r.section_title_bn || DEFAULT_COMMITTEE_SETTINGS.sectionTitleBn),
    sectionSubtitleEn: String(r.section_subtitle_en || DEFAULT_COMMITTEE_SETTINGS.sectionSubtitleEn),
    sectionSubtitleBn: String(r.section_subtitle_bn || DEFAULT_COMMITTEE_SETTINGS.sectionSubtitleBn),
  };
}

// In-memory fallback
const memoryStore: Record<string, string> = {};

function getLocalStore<T>(key: string, defaultValue: T): T {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const item = window.localStorage.getItem(key);
      if (!item) return defaultValue;
      return JSON.parse(item);
    }
    const item = memoryStore[key];
    if (!item) return defaultValue;
    return JSON.parse(item);
  } catch {
    return defaultValue;
  }
}

function setLocalStore<T>(key: string, value: T): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, JSON.stringify(value));
      return;
    }
    memoryStore[key] = JSON.stringify(value);
  } catch {
    try {
      memoryStore[key] = JSON.stringify(value);
    } catch (_) {}
  }
}

// Broadcast Channel for Instant Cross-Tab Sync
let broadcastChannel: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
  try {
    broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    broadcastChannel.onmessage = (event) => {
      if (event.data?.type === 'MEMBERS_UPDATED' && Array.isArray(event.data.payload)) {
        setLocalStore(STORAGE_KEY_MEMBERS, event.data.payload);
        window.dispatchEvent(new CustomEvent('plscf_committee_updated', { detail: event.data.payload }));
      } else if (event.data?.type === 'COMMITTEES_UPDATED' && Array.isArray(event.data.payload)) {
        setLocalStore(STORAGE_KEY_COMMITTEES, event.data.payload);
        window.dispatchEvent(new CustomEvent('plscf_committee_groups_updated', { detail: event.data.payload }));
      } else if (event.data?.type === 'SUBCOMMITTEES_UPDATED' && Array.isArray(event.data.payload)) {
        setLocalStore(STORAGE_KEY_SUBCOMMITTEES, event.data.payload);
        window.dispatchEvent(new CustomEvent('plscf_committee_subgroups_updated', { detail: event.data.payload }));
      } else if (event.data?.type === 'SETTINGS_UPDATED' && event.data.payload) {
        setLocalStore(STORAGE_KEY_SETTINGS, event.data.payload);
        window.dispatchEvent(new CustomEvent('plscf_committee_settings_updated', { detail: event.data.payload }));
      }
    };
  } catch (_) {}
}

let realtimeSubscribed = false;
function ensureRealtimeSubscription() {
  if (realtimeSubscribed || typeof window === 'undefined') return;
  try {
    const refreshPublicOrAdmin = async () => {
      const fresh = await CommitteeService.fetchPublicDirectory();
      if (fresh.success && fresh.data) {
        CommitteeService.saveCommitteesLocallyAndNotify(fresh.data.committees, false);
        CommitteeService.saveSubCommitteesLocallyAndNotify(fresh.data.subCommittees, false);
        CommitteeService.saveMembersLocallyAndNotify(fresh.data.members, false);
        if (fresh.data.settings) {
          CommitteeService.saveSettingsLocallyAndNotify(fresh.data.settings, false);
        }
      }
    };

    supabase
      .channel('organizing_committee_realtime_channel')
      .on('postgres_changes', { event: '*', schema: 'public', table: COMMITTEE_MEMBERS_TABLE }, refreshPublicOrAdmin)
      .on('postgres_changes', { event: '*', schema: 'public', table: COMMITTEE_GROUPS_TABLE }, refreshPublicOrAdmin)
      .on('postgres_changes', { event: '*', schema: 'public', table: COMMITTEE_SUBGROUPS_TABLE }, refreshPublicOrAdmin)
      .on('postgres_changes', { event: '*', schema: 'public', table: COMMITTEE_SETTINGS_TABLE }, async () => {
        await refreshPublicOrAdmin();
        const freshSettings = await CommitteeService.fetchSettingsFromSupabase();
        if (freshSettings.success && freshSettings.data) {
          CommitteeService.saveSettingsLocallyAndNotify(freshSettings.data, false);
        }
      })
      .subscribe();
    realtimeSubscribed = true;
  } catch (_) {}
}

export class CommitteeService {
  /**
   * Returns current parent committees sorted by order.
   */
  static getCommittees(): OrganizingCommittee[] {
    const groups = getLocalStore<OrganizingCommittee[]>(STORAGE_KEY_COMMITTEES, []);
    if (Array.isArray(groups) && groups.length > 0) {
      return [...groups].sort((a, b) => (a.order || 0) - (b.order || 0));
    }
    return [...DEFAULT_COMMITTEES];
  }

  /**
   * Returns current sub-committees sorted by order.
   */
  static getSubCommittees(committeeId?: string): OrganizingSubCommittee[] {
    const subs = getLocalStore<OrganizingSubCommittee[]>(STORAGE_KEY_SUBCOMMITTEES, []);
    const list = Array.isArray(subs) ? subs : [];
    const filtered = committeeId ? list.filter((s) => s.committeeId === committeeId) : list;
    return [...filtered].sort((a, b) => (a.order || 0) - (b.order || 0));
  }

  /**
   * Returns current committee members sorted by order (synchronous read from memory/local store).
   */
  static getMembers(): CommitteeMember[] {
    const members = getLocalStore<CommitteeMember[]>(STORAGE_KEY_MEMBERS, []);
    if (Array.isArray(members) && members.length > 0) {
      return [...members].sort((a, b) => (a.order || 0) - (b.order || 0));
    }
    // Return default 16 members
    return [...DEFAULT_COMMITTEE_MEMBERS].sort((a, b) => (a.order || 0) - (b.order || 0));
  }

  /**
   * Direct fetch of public committee directory (never includes phone or email PII).
   */
  static async fetchPublicDirectory(): Promise<{
    success: boolean;
    data: CommitteeDirectoryData;
    error?: string;
  }> {
    try {
      const { data: rpcData, error: rpcErr } = await supabase.rpc('rpc_get_public_committee_directory');
      if (!rpcErr && rpcData && typeof rpcData === 'object') {
        const committees = Array.isArray((rpcData as any).committees)
          ? (rpcData as any).committees.map(rowToCommittee)
          : [...DEFAULT_COMMITTEES];
        const subCommittees = Array.isArray((rpcData as any).subCommittees)
          ? (rpcData as any).subCommittees.map(rowToSubCommittee)
          : [];
        const members = Array.isArray((rpcData as any).members)
          ? (rpcData as any).members.map((r: Record<string, any>) => rowToMember(r, false))
          : [];
        const settings = (rpcData as any).settings
          ? rowToSettings((rpcData as any).settings)
          : this.getSettings();

        return {
          success: true,
          data: { committees, subCommittees, members, settings },
        };
      }

      // Fallback: query safe public view + non-PII tables
      const [groupsRes, subRes, membersRes, settingsRes] = await Promise.all([
        supabase.from(COMMITTEE_GROUPS_TABLE).select('*').order('display_order', { ascending: true }),
        supabase.from(COMMITTEE_SUBGROUPS_TABLE).select('*').order('display_order', { ascending: true }),
        supabase.from(COMMITTEE_MEMBERS_PUBLIC_VIEW).select('*').order('display_order', { ascending: true }),
        supabase.from(COMMITTEE_SETTINGS_TABLE).select('*').eq('id', 'singleton').maybeSingle(),
      ]);

      if (membersRes.error) {
        return {
          success: false,
          data: {
            committees: this.getCommittees(),
            subCommittees: this.getSubCommittees(),
            members: this.getMembers(),
            settings: this.getSettings(),
          },
          error: membersRes.error.message,
        };
      }

      const committees = Array.isArray(groupsRes.data) && groupsRes.data.length > 0
        ? groupsRes.data.map(rowToCommittee)
        : [...DEFAULT_COMMITTEES];
      const subCommittees = Array.isArray(subRes.data) ? subRes.data.map(rowToSubCommittee) : [];
      const members = Array.isArray(membersRes.data)
        ? membersRes.data.map((r) => rowToMember(r, false))
        : [];
      const settings = settingsRes.data ? rowToSettings(settingsRes.data) : this.getSettings();

      return {
        success: true,
        data: { committees, subCommittees, members, settings },
      };
    } catch (err: any) {
      return {
        success: false,
        data: {
          committees: this.getCommittees(),
          subCommittees: this.getSubCommittees(),
          members: this.getMembers(),
          settings: this.getSettings(),
        },
        error: err?.message || 'Failed to load public committee directory',
      };
    }
  }

  /**
   * Direct fetch of full admin committee directory (includes private phone numbers for admins).
   */
  static async fetchAdminDirectory(): Promise<{
    success: boolean;
    data: CommitteeDirectoryData;
    error?: string;
  }> {
    try {
      const [groupsRes, subRes, membersRes, settingsRes] = await Promise.all([
        supabase.from(COMMITTEE_GROUPS_TABLE).select('*').order('display_order', { ascending: true }),
        supabase.from(COMMITTEE_SUBGROUPS_TABLE).select('*').order('display_order', { ascending: true }),
        supabase.from(COMMITTEE_MEMBERS_TABLE).select('*').order('display_order', { ascending: true }),
        supabase.from(COMMITTEE_SETTINGS_TABLE).select('*').eq('id', 'singleton').maybeSingle(),
      ]);

      if (membersRes.error) {
        // Fallback cleanly to public directory if admin table RLS denied
        return this.fetchPublicDirectory();
      }

      const committees = Array.isArray(groupsRes.data) && groupsRes.data.length > 0
        ? groupsRes.data.map(rowToCommittee)
        : [...DEFAULT_COMMITTEES];
      const subCommittees = Array.isArray(subRes.data) ? subRes.data.map(rowToSubCommittee) : [];
      const members = Array.isArray(membersRes.data)
        ? membersRes.data.map((r) => rowToMember(r, true))
        : [];
      const settings = settingsRes.data ? rowToSettings(settingsRes.data) : this.getSettings();

      return {
        success: true,
        data: { committees, subCommittees, members, settings },
      };
    } catch (err: any) {
      return this.fetchPublicDirectory();
    }
  }

  /**
   * Loads and caches complete public directory asynchronously for Homepage / public views.
   */
  static async loadPublicDirectory(): Promise<CommitteeDirectoryData> {
    ensureRealtimeSubscription();
    const res = await this.fetchPublicDirectory();
    if (res.success && res.data.members.length > 0) {
      this.saveCommitteesLocallyAndNotify(res.data.committees, false);
      this.saveSubCommitteesLocallyAndNotify(res.data.subCommittees, false);
      this.saveMembersLocallyAndNotify(res.data.members, false);
      if (res.data.settings) {
        this.saveSettingsLocallyAndNotify(res.data.settings, false);
      }
      return res.data;
    }

    const members = await this.loadMembers();
    return {
      committees: this.getCommittees(),
      subCommittees: this.getSubCommittees(),
      members,
      settings: this.getSettings(),
    };
  }

  /**
   * Loads and caches complete admin directory asynchronously for Super Admin CMS.
   */
  static async loadAdminDirectory(): Promise<CommitteeDirectoryData> {
    ensureRealtimeSubscription();
    const res = await this.fetchAdminDirectory();
    if (res.success) {
      this.saveCommitteesLocallyAndNotify(res.data.committees, false);
      this.saveSubCommitteesLocallyAndNotify(res.data.subCommittees, false);
      if (res.data.members.length > 0) {
        this.saveMembersLocallyAndNotify(res.data.members, false);
      }
      if (res.data.settings) {
        this.saveSettingsLocallyAndNotify(res.data.settings, false);
      }
      return res.data;
    }
    return res.data;
  }

  /**
   * Direct fetch of committee members from Supabase (admin view first, then safe public view).
   */
  static async fetchFromSupabase(): Promise<{ success: boolean; data: CommitteeMember[]; error?: string }> {
    try {
      const { data, error } = await supabase
        .from(COMMITTEE_MEMBERS_TABLE)
        .select('*')
        .order('display_order', { ascending: true });

      if (!error && Array.isArray(data)) {
        const mapped = data
          .map((r) => rowToMember(r, true))
          .sort((a, b) => (a.order || 0) - (b.order || 0));
        return { success: true, data: mapped };
      }

      const publicRes = await this.fetchPublicDirectory();
      if (publicRes.success) {
        return { success: true, data: publicRes.data.members };
      }

      return { success: false, data: this.getMembers(), error: error?.message || publicRes.error };
    } catch (err: any) {
      return { success: false, data: this.getMembers(), error: err?.message || 'Database query failed' };
    }
  }

  /**
   * Direct fetch of committee settings from Supabase table.
   */
  static async fetchSettingsFromSupabase(): Promise<{ success: boolean; data: CommitteeSettings; error?: string }> {
    try {
      const { data, error } = await supabase
        .from(COMMITTEE_SETTINGS_TABLE)
        .select('*')
        .eq('id', 'singleton')
        .maybeSingle();

      if (error) {
        return { success: false, data: this.getSettings(), error: error.message };
      }

      if (data) {
        const mapped = rowToSettings(data);
        return { success: true, data: mapped };
      }

      return { success: true, data: this.getSettings() };
    } catch (err: any) {
      return { success: false, data: this.getSettings(), error: err?.message || 'Failed to fetch settings' };
    }
  }

  /**
   * Asynchronously loads members from Supabase database.
   * If remote table is populated, syncs to local store.
   * If remote table is empty but local store has custom edits, auto-syncs local edits to Supabase.
   * Otherwise falls back to hosted JSON or default members.
   */
  static async loadMembers(): Promise<CommitteeMember[]> {
    ensureRealtimeSubscription();

    // 1. Try querying Supabase database
    try {
      const remote = await this.fetchFromSupabase();
      if (remote.success && remote.data.length > 0) {
        this.saveMembersLocallyAndNotify(remote.data, false);
        return remote.data;
      }

      // If database returned 0 rows, check if local store has customized members (e.g. from user edit)
      const local = getLocalStore<CommitteeMember[]>(STORAGE_KEY_MEMBERS, []);
      if (Array.isArray(local) && local.length > 0) {
        // Auto-seed local customized roster to Supabase
        await this.syncRosterToDatabase(local);
        return [...local].sort((a, b) => (a.order || 0) - (b.order || 0));
      }
    } catch (_) {}

    // 2. Try fetching from hosted public data file (/data/committee_members.json)
    try {
      if (typeof fetch !== 'undefined') {
        const resp = await fetch(DATA_FILE_URL);
        if (resp.ok) {
          const data: CommitteeMember[] = await resp.json();
          if (Array.isArray(data) && data.length > 0) {
            this.saveMembers(data);
            return [...data].sort((a, b) => (a.order || 0) - (b.order || 0));
          }
        }
      }
    } catch (_) {}

    // 3. Fallback to default 16 members
    this.saveMembers(DEFAULT_COMMITTEE_MEMBERS);
    return [...DEFAULT_COMMITTEE_MEMBERS].sort((a, b) => (a.order || 0) - (b.order || 0));
  }

  /**
   * Saves members locally and dispatches events without re-triggering broadcast loops.
   */
  static saveMembersLocallyAndNotify(members: CommitteeMember[], broadcast = true): void {
    const sorted = [...members].sort((a, b) => (a.order || 0) - (b.order || 0));
    setLocalStore(STORAGE_KEY_MEMBERS, sorted);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('plscf_committee_updated', { detail: sorted }));

      if (broadcast && broadcastChannel) {
        try {
          broadcastChannel.postMessage({ type: 'MEMBERS_UPDATED', payload: sorted });
        } catch (_) {}
      }
    }
  }

  /**
   * Saves members locally and asynchronously syncs to Supabase.
   */
  static saveMembers(members: CommitteeMember[]): void {
    this.saveMembersLocallyAndNotify(members, true);
    // Background database sync
    this.syncRosterToDatabase(members).catch((err) => {
      console.warn('Background Supabase committee sync notice:', err);
    });
  }

  /**
   * Adds a new member, saves to local store, and upserts to Supabase database.
   */
  static addMember(member: Partial<CommitteeMember>): CommitteeMember {
    const current = this.getMembers();
    const newId = member.id || `COM-${Date.now().toString().slice(-4)}`;
    const maxOrder = current.reduce((max, m) => Math.max(max, m.order || 0), 0);
    const newMember: CommitteeMember = {
      ...member,
      id: newId,
      name: member.name || '',
      role: member.role || '',
      desc: member.desc || '',
      img: member.img || '',
      order: member.order !== undefined ? member.order : maxOrder + 1,
      isActive: member.isActive !== false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const updated = [...current, newMember];
    this.saveMembersLocallyAndNotify(updated, true);

    // Asynchronously upsert to Supabase
    (async () => {
      try {
        const { error } = await supabase
          .from(COMMITTEE_MEMBERS_TABLE)
          .upsert(memberToRow(newMember), { onConflict: 'id' });
        if (error) console.error('Failed to add committee member to Supabase:', error.message);
      } catch (err: any) {
        console.error('Exception adding committee member to Supabase:', err);
      }
    })();

    return newMember;
  }

  /**
   * Updates an existing member, saves locally, and upserts to Supabase database.
   */
  static updateMember(id: string, updates: Partial<CommitteeMember>): CommitteeMember | null {
    const current = this.getMembers();
    const idx = current.findIndex((m) => m.id === id);
    if (idx === -1) return null;
    current[idx] = {
      ...current[idx],
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    this.saveMembersLocallyAndNotify(current, true);

    // Asynchronously upsert to Supabase
    (async () => {
      try {
        const { error } = await supabase
          .from(COMMITTEE_MEMBERS_TABLE)
          .upsert(memberToRow(current[idx]), { onConflict: 'id' });
        if (error) console.error('Failed to update committee member in Supabase:', error.message);
      } catch (err: any) {
        console.error('Exception updating committee member in Supabase:', err);
      }
    })();

    return current[idx];
  }

  /**
   * Deletes a member locally and from Supabase database.
   */
  static deleteMember(id: string): boolean {
    const current = this.getMembers();
    const filtered = current.filter((m) => m.id !== id);
    if (filtered.length === current.length) return false;
    this.saveMembersLocallyAndNotify(filtered, true);

    // Asynchronously delete from Supabase
    (async () => {
      try {
        const { error } = await supabase
          .from(COMMITTEE_MEMBERS_TABLE)
          .delete()
          .eq('id', id);
        if (error) console.error('Failed to delete committee member from Supabase:', error.message);
      } catch (err: any) {
        console.error('Exception deleting committee member from Supabase:', err);
      }
    })();

    return true;
  }

  /**
   * Reorders member upwards or downwards and updates orders in Supabase database.
   */
  static reorderMember(id: string, direction: 'up' | 'down'): boolean {
    const current = this.getMembers();
    const idx = current.findIndex((m) => m.id === id);
    if (idx === -1) return false;

    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= current.length) return false;

    // Swap positions
    const temp = current[idx];
    current[idx] = current[targetIdx];
    current[targetIdx] = temp;

    // Renumber orders sequentially
    current.forEach((m, i) => {
      m.order = i + 1;
    });

    this.saveMembersLocallyAndNotify(current, true);

    // Asynchronously update all orders in Supabase
    (async () => {
      try {
        const rows = current.map(memberToRow);
        const { error } = await supabase
          .from(COMMITTEE_MEMBERS_TABLE)
          .upsert(rows, { onConflict: 'id' });
        if (error) console.error('Failed to sync reordered committee members to Supabase:', error.message);
      } catch (err: any) {
        console.error('Exception reordering committee members in Supabase:', err);
      }
    })();

    return true;
  }

  /**
   * Resets committee members to the initial 16 seed members and resets Supabase table.
   */
  static resetToDefault(): CommitteeMember[] {
    const fresh = JSON.parse(JSON.stringify(DEFAULT_COMMITTEE_MEMBERS));
    this.saveMembersLocallyAndNotify(fresh, true);

    // Asynchronously reset Supabase table
    (async () => {
      try {
        await supabase.from(COMMITTEE_MEMBERS_TABLE).delete().neq('id', 'NONE');
        const rows = fresh.map(memberToRow);
        await supabase.from(COMMITTEE_MEMBERS_TABLE).upsert(rows, { onConflict: 'id' });
      } catch (err) {
        console.error('Exception resetting committee members in Supabase:', err);
      }
    })();

    return fresh;
  }

  /**
   * Returns committee display settings.
   */
  static getSettings(): CommitteeSettings {
    const saved = getLocalStore<Partial<CommitteeSettings>>(STORAGE_KEY_SETTINGS, {});
    return {
      ...DEFAULT_COMMITTEE_SETTINGS,
      ...saved,
    };
  }

  /**
   * Saves settings locally and dispatches events.
   */
  static saveSettingsLocallyAndNotify(settings: CommitteeSettings, broadcast = true): void {
    setLocalStore(STORAGE_KEY_SETTINGS, settings);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('plscf_committee_settings_updated', { detail: settings }));

      if (broadcast && broadcastChannel) {
        try {
          broadcastChannel.postMessage({ type: 'SETTINGS_UPDATED', payload: settings });
        } catch (_) {}
      }
    }
  }

  /**
   * Saves committee display settings and upserts to Supabase database.
   */
  static saveSettings(settings: Partial<CommitteeSettings>): CommitteeSettings {
    const current = this.getSettings();
    const updated: CommitteeSettings = { ...current, ...settings };
    this.saveSettingsLocallyAndNotify(updated, true);

    // Asynchronously upsert to Supabase
    (async () => {
      try {
        const { error } = await supabase
          .from(COMMITTEE_SETTINGS_TABLE)
          .upsert(settingsToRow(updated), { onConflict: 'id' });
        if (error) console.error('Failed to save committee settings to Supabase:', error.message);
      } catch (err: any) {
        console.error('Exception saving committee settings to Supabase:', err);
      }
    })();

    return updated;
  }

  /**
   * Force-syncs the entire roster into Supabase PostgreSQL database.
   */
  static async syncRosterToDatabase(members: CommitteeMember[]): Promise<{ success: boolean; error?: string }> {
    try {
      const rows = members.map(memberToRow);
      const { error: upsertErr } = await supabase
        .from(COMMITTEE_MEMBERS_TABLE)
        .upsert(rows, { onConflict: 'id' });

      if (upsertErr) {
        return { success: false, error: upsertErr.message };
      }

      // Cleanup any deleted IDs from Supabase
      const keepIds = members.map((m) => m.id);
      if (keepIds.length > 0) {
        const { data: remoteRows } = await supabase
          .from(COMMITTEE_MEMBERS_TABLE)
          .select('id');
        if (Array.isArray(remoteRows)) {
          const toDelete = remoteRows.filter((r) => !keepIds.includes(r.id)).map((r) => r.id);
          if (toDelete.length > 0) {
            await supabase.from(COMMITTEE_MEMBERS_TABLE).delete().in('id', toDelete);
          }
        }
      }

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Database synchronization failed' };
    }
  }

  /**
   * Validates, compresses, and uploads a committee member photo to Supabase Storage.
   */
  static async uploadMemberPhoto(
    file: File | Blob,
    memberIdOrName?: string
  ): Promise<PhotoUploadResult> {
    try {
      const validation = await validateStudentImage(file);
      if (!validation.valid) {
        return {
          success: false,
          storagePath: '',
          publicUrl: '',
          error: validation.error || 'Invalid image file.',
        };
      }

      const compressed = await compressStudentPhoto(file, {
        maxDimension: 800,
        maxBytes: 150 * 1024,
        preferredMime: 'image/webp',
      });
      const extension = compressed.mimeType.includes('webp')
        ? 'webp'
        : compressed.mimeType.includes('png')
        ? 'png'
        : 'jpg';
      const storagePath = buildCommitteePhotoStoragePath(memberIdOrName, extension);

      const { error } = await supabase.storage
        .from(COMMITTEE_PHOTOS_BUCKET)
        .upload(storagePath, compressed.blob, {
          contentType: compressed.mimeType,
          upsert: false,
          cacheControl: '31536000',
        });

      if (error) {
        return {
          success: false,
          storagePath: '',
          publicUrl: '',
          error: error.message || 'Failed to upload photo to Supabase Storage.',
        };
      }

      const { data: pub } = supabase.storage
        .from(COMMITTEE_PHOTOS_BUCKET)
        .getPublicUrl(storagePath);

      return {
        success: true,
        storagePath,
        publicUrl: pub?.publicUrl || '',
        sizeBytes: compressed.sizeBytes,
      };
    } catch (err: any) {
      return {
        success: false,
        storagePath: '',
        publicUrl: '',
        error: err?.message || 'Unexpected error uploading committee photo.',
      };
    }
  }

  /**
   * Safely deletes an uploaded committee photo object from Supabase Storage bucket.
   */
  static async deleteMemberPhotoFromStorage(photoUrlOrPath?: string | null): Promise<void> {
    try {
      const path = extractCommitteePhotoStoragePath(photoUrlOrPath);
      if (!path) return;
      await supabase.storage.from(COMMITTEE_PHOTOS_BUCKET).remove([path]);
    } catch (err) {
      console.warn('Notice cleaning old committee photo:', err);
    }
  }

  /**
   * Touches organizing_committee_settings timestamp so public realtime homepage subscribers refresh cleanly.
   */
  static async touchSettingsSyncTimestamp(): Promise<void> {
    try {
      await supabase
        .from(COMMITTEE_SETTINGS_TABLE)
        .update({ updated_at: new Date().toISOString() })
        .eq('id', 'singleton');
    } catch (_) {}
  }

  static saveCommitteesLocallyAndNotify(committees: OrganizingCommittee[], broadcast = true): void {
    const sorted = [...committees].sort((a, b) => (a.order || 0) - (b.order || 0));
    setLocalStore(STORAGE_KEY_COMMITTEES, sorted);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('plscf_committee_groups_updated', { detail: sorted }));
      if (broadcast && broadcastChannel) {
        try {
          broadcastChannel.postMessage({ type: 'COMMITTEES_UPDATED', payload: sorted });
        } catch (_) {}
      }
    }
  }

  static saveSubCommitteesLocallyAndNotify(subCommittees: OrganizingSubCommittee[], broadcast = true): void {
    const sorted = [...subCommittees].sort((a, b) => (a.order || 0) - (b.order || 0));
    setLocalStore(STORAGE_KEY_SUBCOMMITTEES, sorted);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('plscf_committee_subgroups_updated', { detail: sorted }));
      if (broadcast && broadcastChannel) {
        try {
          broadcastChannel.postMessage({ type: 'SUBCOMMITTEES_UPDATED', payload: sorted });
        } catch (_) {}
      }
    }
  }

  /**
   * Creates or updates a parent committee in Supabase and local state.
   */
  static async saveCommittee(
    committee: Partial<OrganizingCommittee>,
    existingId?: string
  ): Promise<{ success: boolean; data?: OrganizingCommittee; error?: string }> {
    const current = this.getCommittees();
    const trimmedName = (committee.name || '').trim();
    if (!trimmedName) {
      return { success: false, error: 'Committee name is required.' };
    }

    const dup = current.find(
      (c) => c.id !== existingId && c.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (dup) {
      return { success: false, error: `A committee named "${dup.name}" already exists.` };
    }

    const maxOrder = current.reduce((max, c) => Math.max(max, c.order || 0), 0);
    const id = existingId || committee.id || `COMGRP-${Date.now().toString(36).toUpperCase()}`;
    const existing = existingId ? current.find((c) => c.id === existingId) : undefined;
    const saved: OrganizingCommittee = {
      id,
      name: trimmedName,
      nameBn: committee.nameBn?.trim() || existing?.nameBn,
      slug:
        committee.slug ||
        existing?.slug ||
        `${trimmedName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'committee'}-${id.toLowerCase().slice(-4)}`,
      description: committee.description ?? existing?.description ?? '',
      descriptionBn: committee.descriptionBn ?? existing?.descriptionBn,
      order: committee.order !== undefined ? committee.order : existing?.order ?? maxOrder + 1,
      isVisible: committee.isVisible !== undefined ? committee.isVisible : existing?.isVisible !== false,
      isActive: committee.isActive !== undefined ? committee.isActive : existing?.isActive !== false,
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    try {
      const { error } = await supabase
        .from(COMMITTEE_GROUPS_TABLE)
        .upsert(committeeToRow(saved), { onConflict: 'id' });
      if (error) {
        return { success: false, error: error.message };
      }

      const nextList = existing
        ? current.map((c) => (c.id === id ? saved : c))
        : [...current, saved];
      this.saveCommitteesLocallyAndNotify(nextList, true);
      await this.touchSettingsSyncTimestamp();
      return { success: true, data: saved };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to save committee.' };
    }
  }

  static async deleteCommittee(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const { error } = await supabase.from(COMMITTEE_GROUPS_TABLE).delete().eq('id', id);
      if (error) return { success: false, error: error.message };

      const remainingCommittees = this.getCommittees().filter((c) => c.id !== id);
      const remainingSubs = this.getSubCommittees().filter((sc) => sc.committeeId !== id);
      const updatedMembers = this.getMembers().map((m) =>
        m.committeeId === id ? { ...m, committeeId: DEFAULT_PARENT_COMMITTEE_ID, subCommitteeId: undefined } : m
      );

      this.saveCommitteesLocallyAndNotify(remainingCommittees, true);
      this.saveSubCommitteesLocallyAndNotify(remainingSubs, true);
      this.saveMembersLocallyAndNotify(updatedMembers, true);
      await this.touchSettingsSyncTimestamp();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to delete committee.' };
    }
  }

  static async reorderCommittee(id: string, direction: 'up' | 'down'): Promise<boolean> {
    const list = this.getCommittees();
    const idx = list.findIndex((c) => c.id === id);
    if (idx === -1) return false;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= list.length) return false;

    const swapped = [...list];
    const tmp = swapped[idx];
    swapped[idx] = swapped[targetIdx];
    swapped[targetIdx] = tmp;
    swapped.forEach((c, i) => {
      c.order = i + 1;
    });

    this.saveCommitteesLocallyAndNotify(swapped, true);
    try {
      await supabase
        .from(COMMITTEE_GROUPS_TABLE)
        .upsert(swapped.map(committeeToRow), { onConflict: 'id' });
      await this.touchSettingsSyncTimestamp();
    } catch (err) {
      console.error('Failed to sync committee order:', err);
    }
    return true;
  }

  /**
   * Creates or updates a sub-committee under a parent committee, preventing duplicate names.
   */
  static async saveSubCommittee(
    subCommittee: Partial<OrganizingSubCommittee>,
    existingId?: string
  ): Promise<{ success: boolean; data?: OrganizingSubCommittee; error?: string }> {
    const trimmedName = (subCommittee.name || '').trim();
    const parentId = subCommittee.committeeId || DEFAULT_PARENT_COMMITTEE_ID;
    if (!trimmedName) {
      return { success: false, error: 'Sub-committee name is required.' };
    }

    const allSubs = this.getSubCommittees();
    const dup = allSubs.find(
      (s) =>
        s.committeeId === parentId &&
        s.id !== existingId &&
        s.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (dup) {
      return {
        success: false,
        error: `Sub-committee "${dup.name}" already exists in this committee.`,
      };
    }

    const parentSubs = allSubs.filter((s) => s.committeeId === parentId);
    const maxOrder = parentSubs.reduce((max, s) => Math.max(max, s.order || 0), 0);
    const existing = existingId ? allSubs.find((s) => s.id === existingId) : undefined;
    const id = existingId || subCommittee.id || `SUB-${Date.now().toString(36).toUpperCase()}`;

    const saved: OrganizingSubCommittee = {
      id,
      committeeId: parentId,
      name: trimmedName,
      nameBn: subCommittee.nameBn?.trim() || existing?.nameBn,
      description: subCommittee.description ?? existing?.description ?? '',
      descriptionBn: subCommittee.descriptionBn ?? existing?.descriptionBn,
      order: subCommittee.order !== undefined ? subCommittee.order : existing?.order ?? maxOrder + 1,
      isVisible: subCommittee.isVisible !== undefined ? subCommittee.isVisible : existing?.isVisible !== false,
      isActive: subCommittee.isActive !== undefined ? subCommittee.isActive : existing?.isActive !== false,
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    try {
      const { error } = await supabase
        .from(COMMITTEE_SUBGROUPS_TABLE)
        .upsert(subCommitteeToRow(saved), { onConflict: 'id' });
      if (error) return { success: false, error: error.message };

      const nextList = existing
        ? allSubs.map((s) => (s.id === id ? saved : s))
        : [...allSubs, saved];
      this.saveSubCommitteesLocallyAndNotify(nextList, true);
      await this.touchSettingsSyncTimestamp();
      return { success: true, data: saved };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to save sub-committee.' };
    }
  }

  static async findOrCreateSubCommittee(
    committeeId: string,
    subCommitteeName: string
  ): Promise<{ success: boolean; data?: OrganizingSubCommittee; created?: boolean; error?: string }> {
    const trimmed = subCommitteeName.trim();
    if (!trimmed) return { success: false, error: 'Sub-committee name cannot be empty.' };

    const existing = this.getSubCommittees(committeeId).find(
      (s) => s.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) {
      return { success: true, data: existing, created: false };
    }

    const res = await this.saveSubCommittee({
      committeeId,
      name: trimmed,
      isVisible: true,
      isActive: true,
    });
    return { ...res, created: res.success };
  }

  static async deleteSubCommittee(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const { error } = await supabase.from(COMMITTEE_SUBGROUPS_TABLE).delete().eq('id', id);
      if (error) return { success: false, error: error.message };

      const remainingSubs = this.getSubCommittees().filter((s) => s.id !== id);
      const updatedMembers = this.getMembers().map((m) =>
        m.subCommitteeId === id ? { ...m, subCommitteeId: undefined } : m
      );

      this.saveSubCommitteesLocallyAndNotify(remainingSubs, true);
      this.saveMembersLocallyAndNotify(updatedMembers, true);
      await this.touchSettingsSyncTimestamp();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to delete sub-committee.' };
    }
  }

  static async reorderSubCommittee(id: string, direction: 'up' | 'down'): Promise<boolean> {
    const allSubs = this.getSubCommittees();
    const target = allSubs.find((s) => s.id === id);
    if (!target) return false;
    const siblings = allSubs
      .filter((s) => s.committeeId === target.committeeId)
      .sort((a, b) => (a.order || 0) - (b.order || 0));
    const idx = siblings.findIndex((s) => s.id === id);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= siblings.length) return false;

    const tmp = siblings[idx];
    siblings[idx] = siblings[swapIdx];
    siblings[swapIdx] = tmp;
    siblings.forEach((s, i) => {
      s.order = i + 1;
    });

    const siblingMap = new Map(siblings.map((s) => [s.id, s]));
    const merged = allSubs.map((s) => siblingMap.get(s.id) || s);
    this.saveSubCommitteesLocallyAndNotify(merged, true);
    try {
      await supabase
        .from(COMMITTEE_SUBGROUPS_TABLE)
        .upsert(siblings.map(subCommitteeToRow), { onConflict: 'id' });
      await this.touchSettingsSyncTimestamp();
    } catch (err) {
      console.error('Failed to sync sub-committee order:', err);
    }
    return true;
  }

  /**
   * Database-authoritative save/update for a single member.
   */
  static async saveMemberAsync(
    member: Partial<CommitteeMember>,
    existingId?: string
  ): Promise<{ success: boolean; data?: CommitteeMember; error?: string }> {
    const current = this.getMembers();
    const existing = existingId ? current.find((m) => m.id === existingId) : undefined;
    const maxOrder = current.reduce((max, m) => Math.max(max, m.order || 0), 0);
    const id = existingId || member.id || `COM-${Date.now().toString().slice(-6)}`;

    const designationVal = (member.designation || member.role || existing?.designation || existing?.role || '').trim();
    const responsibilityVal = (member.responsibility ?? member.desc ?? existing?.responsibility ?? existing?.desc ?? '').trim();

    const saved: CommitteeMember = {
      ...(existing || {}),
      ...member,
      id,
      committeeId: member.committeeId || existing?.committeeId || DEFAULT_PARENT_COMMITTEE_ID,
      subCommitteeId:
        member.subCommitteeId !== undefined ? member.subCommitteeId || undefined : existing?.subCommitteeId,
      name: (member.name || existing?.name || '').trim(),
      role: designationVal,
      designation: designationVal,
      desc: responsibilityVal,
      responsibility: responsibilityVal,
      img: member.img !== undefined ? member.img : existing?.img || '',
      photoStoragePath:
        member.photoStoragePath !== undefined
          ? member.photoStoragePath
          : extractCommitteePhotoStoragePath(member.img ?? existing?.img) || undefined,
      order: member.order !== undefined ? member.order : existing?.order ?? maxOrder + 1,
      isActive: member.isActive !== undefined ? member.isActive : existing?.isActive !== false,
      isFeatured: member.isFeatured !== undefined ? member.isFeatured : existing?.isFeatured === true,
      isVisible: member.isVisible !== undefined ? member.isVisible : existing?.isVisible !== false,
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    try {
      const { error } = await supabase
        .from(COMMITTEE_MEMBERS_TABLE)
        .upsert(memberToRow(saved), { onConflict: 'id' });
      if (error) return { success: false, error: error.message };

      const nextList = existing
        ? current.map((m) => (m.id === id ? saved : m))
        : [...current, saved];
      this.saveMembersLocallyAndNotify(nextList, true);
      await this.touchSettingsSyncTimestamp();
      return { success: true, data: saved };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to save member to database.' };
    }
  }

  /**
   * Moves a member to another committee and/or sub-committee.
   */
  static async moveMember(
    memberId: string,
    targetCommitteeId: string,
    targetSubCommitteeId?: string
  ): Promise<{ success: boolean; data?: CommitteeMember; error?: string }> {
    return this.saveMemberAsync(
      {
        committeeId: targetCommitteeId,
        subCommitteeId: targetSubCommitteeId || undefined,
      },
      memberId
    );
  }

  /**
   * Updates or removes a member's photo and deletes replaced bucket object cleanly.
   */
  static async updateMemberPhotoAsync(
    memberId: string,
    newPublicUrl: string,
    newStoragePath?: string
  ): Promise<{ success: boolean; data?: CommitteeMember; error?: string }> {
    const existing = this.getMembers().find((m) => m.id === memberId);
    const oldUrlOrPath = existing?.photoStoragePath || existing?.img;

    const res = await this.saveMemberAsync(
      {
        img: newPublicUrl,
        photoStoragePath: newStoragePath || extractCommitteePhotoStoragePath(newPublicUrl) || undefined,
      },
      memberId
    );

    if (res.success && oldUrlOrPath && oldUrlOrPath !== newPublicUrl && oldUrlOrPath !== newStoragePath) {
      await this.deleteMemberPhotoFromStorage(oldUrlOrPath);
    }
    return res;
  }

  /**
   * Atomic server-side Bulk CSV Import using `rpc_admin_bulk_import_committee_members`.
   * Rolls back completely if any row fails. Automatically refreshes admin & homepage state.
   */
  static async bulkImportCsvMembers(params: {
    committeeId: string | null;
    newCommittee?: { name: string; nameBn?: string; description?: string; isVisible?: boolean } | null;
    rows: Array<{
      full_name: string;
      batch?: string;
      year?: string;
      phone_number?: string;
      sub_committee?: string;
      designation: string;
      responsibility?: string;
      action?: 'insert' | 'update' | 'skip';
    }>;
    duplicateMode: 'skip' | 'update';
  }): Promise<{
    success: boolean;
    committeeId?: string;
    totalProcessed?: number;
    insertedCount?: number;
    updatedCount?: number;
    skippedCount?: number;
    createdSubCommitteesCount?: number;
    createdSubCommittees?: Array<{ id: string; name: string }>;
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_admin_bulk_import_committee_members', {
        p_committee_id: params.committeeId === '__NEW__' ? null : params.committeeId,
        p_new_committee: params.newCommittee || null,
        p_rows: params.rows,
        p_duplicate_mode: params.duplicateMode,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      // Reload authoritative database hierarchy after atomic commit
      await this.loadAdminDirectory();
      return {
        success: true,
        committeeId: data?.committeeId,
        totalProcessed: Number(data?.totalProcessed || 0),
        insertedCount: Number(data?.insertedCount || 0),
        updatedCount: Number(data?.updatedCount || 0),
        skippedCount: Number(data?.skippedCount || 0),
        createdSubCommitteesCount: Number(data?.createdSubCommitteesCount || 0),
        createdSubCommittees: Array.isArray(data?.createdSubCommittees) ? data.createdSubCommittees : [],
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Atomic CSV import failed.' };
    }
  }
}
