import { FIRST_SEASON } from "@slipstream/shared";
import { currentSeason } from "../lib/season";
import { Message } from "./ui";

export function SeasonNotFound() {
  return (
    <Message title="No such season">
      Slipstream covers {FIRST_SEASON} to {currentSeason()}.
    </Message>
  );
}
