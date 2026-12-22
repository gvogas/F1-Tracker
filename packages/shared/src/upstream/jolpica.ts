import { z } from "zod";

// Jolpica (Ergast format) returns every number as a string. Each exported schema
// validates the MRData envelope and unwraps the *Table to the row array.

const Session = z.looseObject({ date: z.string(), time: z.string().optional() });

export const JolpicaCircuit = z.looseObject({
  circuitId: z.string(),
  circuitName: z.string(),
  Location: z.looseObject({
    lat: z.string(),
    long: z.string(),
    locality: z.string(),
    country: z.string(),
  }),
});

export const JolpicaDriverInfo = z.looseObject({
  driverId: z.string(),
  permanentNumber: z.string().optional(),
  code: z.string().optional(),
  givenName: z.string(),
  familyName: z.string(),
  dateOfBirth: z.string().optional(),
  nationality: z.string().optional(),
});

export const JolpicaConstructorInfo = z.looseObject({
  constructorId: z.string(),
  name: z.string(),
  nationality: z.string().optional(),
});

export const JolpicaRace = z.looseObject({
  season: z.string(),
  round: z.string(),
  raceName: z.string(),
  Circuit: JolpicaCircuit,
  date: z.string(),
  time: z.string().optional(),
  FirstPractice: Session.optional(),
  SecondPractice: Session.optional(),
  ThirdPractice: Session.optional(),
  Qualifying: Session.optional(),
  Sprint: Session.optional(),
  SprintQualifying: Session.optional(),
  SprintShootout: Session.optional(),
});

export const JolpicaResult = z.looseObject({
  number: z.string(),
  position: z.string(),
  positionText: z.string(),
  points: z.string(),
  Driver: JolpicaDriverInfo,
  Constructor: JolpicaConstructorInfo,
  grid: z.string(),
  laps: z.string(),
  status: z.string(),
  Time: z.looseObject({ millis: z.string().optional(), time: z.string().optional() }).optional(),
});

export const JolpicaSchedule = z
  .looseObject({
    MRData: z.looseObject({ RaceTable: z.looseObject({ Races: z.array(JolpicaRace) }) }),
  })
  .transform((v) => v.MRData.RaceTable.Races);

export const JolpicaResults = z
  .looseObject({
    MRData: z.looseObject({
      RaceTable: z.looseObject({
        Races: z.array(JolpicaRace.extend({ Results: z.array(JolpicaResult) })),
      }),
    }),
  })
  .transform((v) => v.MRData.RaceTable.Races);

export const JolpicaSprintResults = z
  .looseObject({
    MRData: z.looseObject({
      RaceTable: z.looseObject({
        Races: z.array(JolpicaRace.extend({ SprintResults: z.array(JolpicaResult) })),
      }),
    }),
  })
  .transform((v) =>
    v.MRData.RaceTable.Races.map(({ SprintResults, ...race }) => ({
      ...race,
      Results: SprintResults,
    })),
  );

/** Q1–Q3 are absent for segments a driver did not take part in. */
export const JolpicaQualifyingResult = z.looseObject({
  number: z.string(),
  position: z.string().optional(),
  Driver: JolpicaDriverInfo,
  Constructor: JolpicaConstructorInfo,
  Q1: z.string().optional(),
  Q2: z.string().optional(),
  Q3: z.string().optional(),
});

export const JolpicaQualifying = z
  .looseObject({
    MRData: z.looseObject({
      RaceTable: z.looseObject({
        Races: z.array(JolpicaRace.extend({ QualifyingResults: z.array(JolpicaQualifyingResult) })),
      }),
    }),
  })
  .transform((v) => v.MRData.RaceTable.Races);

const DriverStanding = z.looseObject({
  position: z.string().optional(),
  positionText: z.string(),
  points: z.string(),
  wins: z.string(),
  Driver: JolpicaDriverInfo,
  Constructors: z.array(JolpicaConstructorInfo),
});

const ConstructorStanding = z.looseObject({
  position: z.string().optional(),
  positionText: z.string(),
  points: z.string(),
  wins: z.string(),
  Constructor: JolpicaConstructorInfo,
});

export const JolpicaDriverStandings = z
  .looseObject({
    MRData: z.looseObject({
      StandingsTable: z.looseObject({
        StandingsLists: z.array(
          z.looseObject({
            season: z.string(),
            round: z.string(),
            DriverStandings: z.array(DriverStanding),
          }),
        ),
      }),
    }),
  })
  .transform((v) => v.MRData.StandingsTable.StandingsLists);

export const JolpicaConstructorStandings = z
  .looseObject({
    MRData: z.looseObject({
      StandingsTable: z.looseObject({
        StandingsLists: z.array(
          z.looseObject({
            season: z.string(),
            round: z.string(),
            ConstructorStandings: z.array(ConstructorStanding),
          }),
        ),
      }),
    }),
  })
  .transform((v) => v.MRData.StandingsTable.StandingsLists);

export const JolpicaDrivers = z
  .looseObject({
    MRData: z.looseObject({ DriverTable: z.looseObject({ Drivers: z.array(JolpicaDriverInfo) }) }),
  })
  .transform((v) => v.MRData.DriverTable.Drivers);

export const JolpicaConstructors = z
  .looseObject({
    MRData: z.looseObject({
      ConstructorTable: z.looseObject({ Constructors: z.array(JolpicaConstructorInfo) }),
    }),
  })
  .transform((v) => v.MRData.ConstructorTable.Constructors);
