import { HolderIdeas } from "@/components/site/HolderIdeas";

export const metadata = {
  title: "Holder votes and questions",
  description: "$CORBEL holders ask questions with their answers and vote on each other's, weighted by what they hold. The most backed go on chain, where every vote has a transaction and anyone can recount the result.",
};

/** /vote: drawn by components/site/HolderIdeas inside the site's own width. */
export default function VotePage() {
  return (
    <main>
      <HolderIdeas />
    </main>
  );
}
