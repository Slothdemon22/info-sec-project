import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";
import good from "../../../../fixtures/good-architecture.json";
import microservices from "../../../../fixtures/good-microservices.json";
import iot from "../../../../fixtures/good-iot.json";
import unencrypted from "../../../../fixtures/adverse-unencrypted-pii.json";
import exposed from "../../../../fixtures/adverse-exposed-datastore.json";
import weak from "../../../../fixtures/adverse-weak-process.json";

/** Ready-made starting points for a new model. The adverse ones are good for trying the analysis. */
export const SAMPLES: ReadonlyArray<{ id: string; label: string; model: ArchitectureModel }> = [
  { id: "good-web", label: "Web app (sound design)", model: ArchitectureModelSchema.parse(good) },
  { id: "good-microservices", label: "Microservices shop (sound design)", model: ArchitectureModelSchema.parse(microservices) },
  { id: "good-iot", label: "IoT platform (sound design)", model: ArchitectureModelSchema.parse(iot) },
  { id: "bad-unencrypted", label: "Customer portal (unencrypted data)", model: ArchitectureModelSchema.parse(unencrypted) },
  { id: "bad-exposed", label: "Partner feed (exposed datastore)", model: ArchitectureModelSchema.parse(exposed) },
  { id: "bad-weak", label: "Billing API (weak controls)", model: ArchitectureModelSchema.parse(weak) },
];
