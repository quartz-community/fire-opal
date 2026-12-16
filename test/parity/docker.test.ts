import { docker } from "../../src/languages/docker";
import { corpus } from "./corpus";
import { PIECES } from "./docker-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "docker",
  grammar: docker,
  pieces: PIECES,
  files: corpus("docker"),
  cases: 10000,
});
