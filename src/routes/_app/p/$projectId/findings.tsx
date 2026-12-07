import {
  createFileRoute,
  Link,
  Outlet,
  useParams,
} from "@tanstack/react-router";
import { PageFrame, PageHead } from "@/client/components/optic";

export const Route = createFileRoute("/_app/p/$projectId/findings")({
  component: FindingsLayout,
});

function FindingsLayout() {
  // Only the detail route has a finding id, and only it links back.
  const { projectId, findingId } = useParams({ strict: false });

  return (
    <PageFrame
      head={
        <PageHead
          title={findingId ?? "Findings"}
          description={
            findingId
              ? undefined
              : "What was found, shipped and re-measured, by stage"
          }
          parent={
            projectId && findingId ? (
              <Link
                className="o-crumb-link"
                to="/p/$projectId/findings"
                params={{ projectId }}
              >
                Findings
              </Link>
            ) : undefined
          }
        />
      }
    >
      <Outlet />
    </PageFrame>
  );
}
