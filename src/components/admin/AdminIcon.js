// Original 20px admin glyphs. A shared stroke keeps the dense UI visually quiet.
const shapes = {
  employees: <><circle cx="7" cy="6" r="2.25"/><path d="M2.5 16v-1.5a4.5 4.5 0 0 1 9 0V16M13 3.8a2.4 2.4 0 0 1 0 4.6M14 11a4 4 0 0 1 3.5 4v1"/></>,
  content: <><path d="M5 2.5h6.5L16 7v10.5H5zM11.5 2.5V7H16M8 10h5M8 13h5"/></>,
  media: <><rect x="2.5" y="3.5" width="15" height="13" rx="2"/><circle cx="7" cy="8" r="1.4"/><path d="m3 14 4-3 3 2 3.5-4 3.5 5"/></>,
  academy: <><path d="M10 5.5C7.5 3.5 5 3.5 2.5 4v12c2.5-.5 5-.5 7.5 1.5 2.5-2 5-2 7.5-1.5V4c-2.5-.5-5-.5-7.5 1.5Zm0 0v12M5 7.5l2 .5M13 8l2-.5"/></>,
  access: <><rect x="2.5" y="3" width="15" height="14" rx="2"/><path d="M6 7h3M6 12h3"/><circle cx="13" cy="7" r="1.5"/><path d="m11.5 12 1 1 2-2"/></>,
  settings: <><path d="M3 5h5m4 0h5M3 10h9m4 0h1M3 15h2m4 0h8"/><circle cx="10" cy="5" r="2"/><circle cx="14" cy="10" r="2"/><circle cx="7" cy="15" r="2"/></>,
  recruiting: <><path d="M7 5V3.5h6V5"/><rect x="2.5" y="5.5" width="15" height="11.5" rx="2"/><path d="M3 10h14M8 9v3h4V9"/></>,
  graph: <><rect x="7.5" y="2.5" width="5" height="4" rx="1"/><rect x="2.5" y="13.5" width="5" height="4" rx="1"/><rect x="12.5" y="13.5" width="5" height="4" rx="1"/><path d="M10 6.5v3.5M5 13.5V10h10v3.5"/></>,
  search: <><circle cx="8.5" cy="8.5" r="5"/><path d="m12 12 4.5 4.5"/></>,
  chevron: <path d="m6 8 4 4 4-4"/>,
};
export function AdminIcon({name,size=18,...props}) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{shapes[name]||shapes.content}</svg>;
}
