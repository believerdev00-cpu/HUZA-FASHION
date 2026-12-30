// A template mounts again on every navigation, so each shop page fades in gently (globals.css).
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-enter flex flex-1 flex-col">{children}</div>;
}
