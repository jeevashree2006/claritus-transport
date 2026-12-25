/**
 * Layout of the "All Settings" hub: panels -> category cards -> links.
 *
 * A link is either
 *   { section: '<server section key>' }  - opens that section's editor (/settings?tab=<key>);
 *                                          its title comes from the server, and it is hidden
 *                                          if the server has no such section
 *   { label, path, keywords }            - opens another page of the app
 *
 * `tone` picks the card header tint from the theme (success, danger, warning, info, primary).
 */
import { Bot, Building2, ChartColumnBig, History, Palette, Route, Truck } from 'lucide-react';

export const SETTINGS_HUB = [
  {
    key: 'organization',
    title: 'Organization Settings',
    cards: [
      {
        key: 'organization',
        title: 'Organization',
        icon: Building2,
        tone: 'success',
        links: [{ section: 'general' }, { section: 'reports' }],
      },
      {
        key: 'appearance',
        title: 'Theme',
        icon: Palette,
        tone: 'primary',
        links: [{ section: 'appearance' }],
      },
      {
        key: 'activity',
        title: 'Activity & Access',
        icon: History,
        tone: 'danger',
        links: [{ label: 'Audit logs', path: '/audit-logs', keywords: 'history changes who changed log' }],
      },
    ],
  },
  {
    key: 'transport',
    title: 'Transport Settings',
    cards: [
      {
        key: 'trips',
        title: 'Trips',
        icon: Route,
        tone: 'warning',
        links: [
          { section: 'trips' },
          { section: 'payments' },
          { label: 'Requirements', path: '/requirements', keywords: 'enquiry trip booking load' },
        ],
      },
      {
        key: 'transporters',
        title: 'Transporters',
        icon: Truck,
        tone: 'info',
        links: [
          { section: 'vetting' },
          { label: 'Transporter directory', path: '/transporters', keywords: 'vendors bank details vehicles' },
        ],
      },
      {
        key: 'automation',
        title: 'Automation',
        icon: Bot,
        tone: 'primary',
        links: [
          { section: 'whatsapp' },
          { section: 'calls' },
          { label: 'Agent workflow', path: '/agent-workflow', keywords: 'ai agent whatsapp quotes' },
        ],
      },
    ],
  },
  {
    key: 'insights',
    title: 'Reports & Insights',
    cards: [
      {
        key: 'insights',
        title: 'Insights',
        icon: ChartColumnBig,
        tone: 'info',
        links: [
          { section: 'dailyReport' },
          { label: 'Dashboard', path: '/dashboard', keywords: 'kpi overview' },
          { label: 'Success rate', path: '/success-rate', keywords: 'participation transporter performance' },
        ],
      },
    ],
  },
];
