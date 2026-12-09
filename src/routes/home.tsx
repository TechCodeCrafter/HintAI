import { createFileRoute } from "@tanstack/react-router";
import { ContextHome } from "@/components/context-home";
import { RequireAuth } from "@/components/require-auth";

export const Route = createFileRoute("/home")({
  head: () => ({
    meta: [
      { title: "Home | MeetHint" },
      {
        name: "description",
        content: "Ask a question or start a live session from your Knowledge Spaces.",
      },
    ],
  }),
  component: Home,
});

function Home() {
  return (
    <RequireAuth>
      <ContextHome />
    </RequireAuth>
  );
}
