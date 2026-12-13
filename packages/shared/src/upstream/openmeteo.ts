import { z } from "zod";

export const OpenMeteoHourly = z.looseObject({
  latitude: z.number(),
  longitude: z.number(),
  hourly: z.looseObject({
    time: z.array(z.string()),
    temperature_2m: z.array(z.number().nullable()),
    precipitation_probability: z.array(z.number().nullable()),
    wind_speed_10m: z.array(z.number().nullable()),
  }),
});
