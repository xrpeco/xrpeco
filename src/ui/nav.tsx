import { Link } from '@void/react';
import {
  BookOpen,
  BookUser,
  CirclePlus,
  HandCoins,
  HandHeart,
  HeartHandshake,
  Home,
  Landmark,
  Map,
  MessagesSquare,
  PhoneCall,
  QrCode,
  Radio,
  Search,
  ShoppingBasket,
  Siren,
  Ticket,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import useOnline from '../lib/useOnline.ts';

type NavItem = {
  href: ComponentProps<typeof Link>['href'];
  icon: LucideIcon;
  label: () => ReactNode;
};

// The four pillars. The drawer, the desktop header and the footer list them grouped; the dock picks five places.
// `match` lists the paths that light a pillar up, in the header and the dock alike.
export const navGroups: ReadonlyArray<
  NavItem & { items: ReadonlyArray<NavItem>; match: ReadonlyArray<string> }
> = [
  {
    href: '/#boxes',
    icon: HandHeart,
    items: [
      {
        href: '/#boxes',
        icon: HandHeart,
        label: () => <fbt desc="Nav: donation boxes listed on the home page">Donation boxes</fbt>,
      },
      {
        href: '/give',
        icon: ShoppingBasket,
        label: () => <fbt desc="Nav: give to several donation boxes at once">Donation basket</fbt>,
      },
      {
        href: '/hanko',
        icon: Landmark,
        label: () => <fbt desc="Nav: hankocho stamp book of donations">Stamp book</fbt>,
      },
      {
        href: '/directory',
        icon: BookOpen,
        label: () => (
          <fbt desc="Nav: directory of donation boxes and XRP-accepting places">
            Give &amp; spend
          </fbt>
        ),
      },
      {
        href: '/search',
        icon: Search,
        label: () => (
          <fbt desc="Nav: search donation boxes, areas and verified shops">Search &amp; areas</fbt>
        ),
      },
      {
        href: '/new',
        icon: CirclePlus,
        label: () => <fbt desc="Home: create campaign button">Open a donation box</fbt>,
      },
    ],
    match: ['/give', '/hanko', '/new', '/c/', '/directory', '/search'],
    label: () => <fbt desc="Nav pillar: giving">Give</fbt>,
  },
  {
    href: '/anpi',
    icon: HeartHandshake,
    items: [
      {
        href: '/anpi',
        icon: HeartHandshake,
        label: () => <fbt desc="Nav: report or check safety">Safety check</fbt>,
      },
      {
        href: '/board',
        icon: MessagesSquare,
        label: () => <fbt desc="Nav: bulletin board">Board</fbt>,
      },
      {
        href: '/contacts',
        icon: BookUser,
        label: () => <fbt desc="Nav: contacts">Contacts</fbt>,
      },
      {
        href: '/call',
        icon: PhoneCall,
        label: () => <fbt desc="Nav: P2P video and audio call">Video / Voice Call</fbt>,
      },
      {
        href: '/proxy',
        icon: HandHeart,
        label: () => <fbt desc="Nav: act for someone without a phone">Proxy</fbt>,
      },
    ],
    match: ['/anpi', '/board', '/contacts', '/call', '/proxy'],
    label: () => <fbt desc="Nav pillar: safety">Safety</fbt>,
  },
  {
    href: '/disaster',
    icon: Siren,
    items: [
      {
        href: '/relief',
        icon: HandCoins,
        label: () => <fbt desc="Nav: time-bound disaster relief disbursement">Relief aid</fbt>,
      },
      {
        href: '/vouchers',
        icon: Ticket,
        label: () => <fbt desc="Nav: standalone MPT voucher program">Vouchers (MPT)</fbt>,
      },
      { href: '/map', icon: Map, label: () => <fbt desc="Nav: disaster map">Map</fbt> },
      {
        href: '/disaster',
        icon: Siren,
        label: () => <fbt desc="Nav: disaster information">Disaster info</fbt>,
      },
      {
        href: '/news',
        icon: Radio,
        label: () => <fbt desc="Nav: official disaster alerts and news">Alerts</fbt>,
      },
    ],
    match: ['/relief', '/vouchers', '/map', '/disaster', '/news', '/area/'],
    label: () => <fbt desc="Nav pillar: disaster">Disaster</fbt>,
  },
  {
    href: '/wallet',
    icon: Wallet,
    items: [
      { href: '/pay', icon: HandCoins, label: () => <fbt desc="Nav: pay">Pay</fbt> },
      { href: '/receive', icon: QrCode, label: () => <fbt desc="Nav: receive">Receive</fbt> },
      { href: '/wallet', icon: Wallet, label: () => <fbt desc="Nav: wallet">Wallet</fbt> },
    ],
    match: ['/pay', '/receive', '/wallet'],
    label: () => <fbt desc="Nav pillar: wallet">Wallet</fbt>,
  },
];

const [, safety, disaster] = navGroups;

// One thumb on a phone: `match` lists the paths that light each place up. Shelters and alerts beat giving here,
// which stays one tap away on the home page.
export const dockItems: ReadonlyArray<NavItem & { match: ReadonlyArray<string> }> = [
  { href: '/', icon: Home, label: () => <fbt desc="Nav: home">Home</fbt>, match: ['/'] },
  safety,
  disaster,
  { href: '/pay', icon: HandCoins, label: () => <fbt desc="Nav: pay">Pay</fbt>, match: ['/pay'] },
  {
    href: '/wallet',
    icon: Wallet,
    label: () => <fbt desc="Nav: wallet">Wallet</fbt>,
    match: ['/wallet', '/receive'],
  },
];

// Void's client navigation fetches page data, which fails offline; a document load hits the worker's cache.
export const OfflineLink = ({
  children,
  ...props
}: ComponentProps<typeof Link> & { children: ReactNode }) => {
  const online = useOnline();

  return (
    <Link {...props} reloadDocument={!online || undefined}>
      {children}
    </Link>
  );
};

// Whole path segments only: '/new' must not light up on '/news'. A prefix that ends in '/' ('/c/') matches below it.
export const isActive = (href: string, pathname: string) =>
  pathname === href ||
  (href !== '/' && pathname.startsWith(href.endsWith('/') ? href : `${href}/`));

export const groupActive = (group: { match: ReadonlyArray<string> }, pathname: string) =>
  group.match.some((prefix) => isActive(prefix, pathname));
