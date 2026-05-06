import * as ticketActivities from "./ticketActivities";

// Intentionally small surface area: the Worker can spread this into its `activities` map
// without any workflow importing DB code.
export const activities = {
  ...ticketActivities,
};

