import Foundation
import HealthKit

/// Daily totals out of HealthKit, never raw samples: one summary per local calendar day, with only the fields that have
/// data. The server keeps each day as it comes (`POST /api/health`), so every read covers the whole window again.
enum HealthReader {
  /// One field per day: a sum, an average or the latest value. One query each, since cumulative and discrete options
  /// can't be mixed in one statistics query.
  static let quantities: [(field: String, id: HKQuantityTypeIdentifier, options: HKStatisticsOptions, unit: HKUnit)] = [
    ("steps", .stepCount, .cumulativeSum, .count()),
    ("activeKcal", .activeEnergyBurned, .cumulativeSum, .kilocalorie()),
    ("exerciseMin", .appleExerciseTime, .cumulativeSum, .minute()),
    ("restingHR", .restingHeartRate, .discreteAverage, .count().unitDivided(by: .minute())),
    ("hrvMs", .heartRateVariabilitySDNN, .discreteAverage, .secondUnit(with: .milli)),
    ("weightKg", .bodyMass, .mostRecent, .gramUnit(with: .kilo)),
  ]
  static let sleep = HKCategoryType(.sleepAnalysis)

  /// Everything read, for Health's permission sheet.
  static var readTypes: Set<HKObjectType> {
    Set(quantities.map { HKQuantityType($0.id) as HKObjectType } + [sleep, HKObjectType.workoutType()])
  }

  /// The types whose new samples wake the app: a night's sleep, the day's steps, a workout.
  static var wakeTypes: [HKSampleType] {
    [sleep, HKQuantityType(.stepCount), HKObjectType.workoutType()]
  }

  /// The last `count` local days, oldest first, each `{ date, ...fields }`; nil when every read failed (Health's data
  /// can't be read while the phone is locked, or nothing was ever allowed to be asked).
  static func days(store: HKHealthStore, count: Int) async -> [[String: Any]]? {
    let cal = Calendar.current
    let today = cal.startOfDay(for: Date())
    guard count > 0, let start = cal.date(byAdding: .day, value: -(count - 1), to: today) else { return [] }
    let span = HKQuery.predicateForSamples(withStart: start, end: nil, options: .strictStartDate)
    var out: [String: [String: Any]] = [:]
    var read = false
    func put(_ day: Date, _ field: String, _ value: Any) {
      out[stamp(day, "yyyy-MM-dd"), default: [:]][field] = value
    }

    for q in quantities {
      let query = HKStatisticsCollectionQueryDescriptor(
        predicate: .quantitySample(type: HKQuantityType(q.id), predicate: span),
        options: q.options, anchorDate: today, intervalComponents: DateComponents(day: 1))
      guard let stats = try? await query.result(for: store) else { continue }
      read = true
      for s in stats.statistics() {
        guard let v = (s.sumQuantity() ?? s.averageQuantity() ?? s.mostRecentQuantity())?.doubleValue(for: q.unit) else {
          continue
        }
        put(s.startDate, q.field, q.field == "weightKg" ? (v * 10).rounded() / 10 : Int(v.rounded()))
      }
    }

    // Sleep: the night that ends on each day, 18:00 the day before to 18:00. A watch and the phone often both record the
    // same night, so overlapping asleep intervals are merged and count once.
    func evening(_ day: Date) -> Date { cal.date(bySettingHour: 18, minute: 0, second: 0, of: day) ?? day }
    if let first = cal.date(byAdding: .day, value: -1, to: start) {
      let asleep = NSCompoundPredicate(andPredicateWithSubpredicates: [
        HKQuery.predicateForSamples(withStart: evening(first), end: nil),
        HKCategoryValueSleepAnalysis.predicateForSamples(equalTo: HKCategoryValueSleepAnalysis.allAsleepValues),
      ])
      let nights = HKSampleQueryDescriptor(
        predicates: [.categorySample(type: sleep, predicate: asleep)], sortDescriptors: [SortDescriptor(\.startDate)])
      if let samples = try? await nights.result(for: store) {
        read = true
        for n in 0..<count {
          guard let day = cal.date(byAdding: .day, value: n, to: start),
            let before = cal.date(byAdding: .day, value: -1, to: day)
          else { continue }
          let from = evening(before)
          let to = evening(day)
          var merged: [(start: Date, end: Date)] = []  // sorted by start, so clipping keeps the order
          for s in samples {
            let a = max(s.startDate, from)
            let b = min(s.endDate, to)
            guard a < b else { continue }
            if let last = merged.last, a <= last.end {
              merged[merged.count - 1].end = max(last.end, b)
            } else {
              merged.append((a, b))
            }
          }
          guard let firstSpan = merged.first, let lastSpan = merged.last else { continue }
          let seconds = merged.reduce(0.0) { $0 + $1.end.timeIntervalSince($1.start) }
          put(day, "sleepMin", Int((seconds / 60).rounded()))
          put(day, "bedtime", stamp(firstSpan.start, "HH:mm"))
          put(day, "wake", stamp(lastSpan.end, "HH:mm"))
        }
      }
    }

    let workouts = HKSampleQueryDescriptor(predicates: [.workout(span)], sortDescriptors: [SortDescriptor(\.startDate)])
    if let list = try? await workouts.result(for: store) {
      read = true
      for w in list {
        var one: [String: Any] = [
          "type": name(w.workoutActivityType), "min": Int((w.duration / 60).rounded()), "at": stamp(w.startDate, "HH:mm"),
        ]
        if let kcal = w.statistics(for: HKQuantityType(.activeEnergyBurned))?.sumQuantity()?.doubleValue(for: .kilocalorie()) {
          one["kcal"] = Int(kcal.rounded())
        }
        let key = stamp(w.startDate, "yyyy-MM-dd")
        let before = out[key]?["workouts"] as? [[String: Any]] ?? []
        put(w.startDate, "workouts", before + [one])
      }
    }

    guard read else { return nil }
    return out.keys.sorted().map { date in
      var day = out[date] ?? [:]
      day["date"] = date
      return day
    }
  }

  /// A fixed format in the phone's time zone, whatever its 12- or 24-hour setting.
  private static func stamp(_ date: Date, _ format: String) -> String {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = format
    return f.string(from: date)
  }

  /// HealthKit has no names for its workout types: the common ones, "Workout" for the rest.
  private static func name(_ t: HKWorkoutActivityType) -> String {
    switch t {
    case .running: "Running"
    case .walking: "Walking"
    case .hiking: "Hiking"
    case .cycling: "Cycling"
    case .swimming: "Swimming"
    case .rowing: "Rowing"
    case .elliptical: "Elliptical"
    case .stairClimbing, .stairs: "Stairs"
    case .traditionalStrengthTraining: "Strength training"
    case .functionalStrengthTraining: "Functional strength"
    case .coreTraining: "Core training"
    case .highIntensityIntervalTraining: "HIIT"
    case .mixedCardio: "Cardio"
    case .crossTraining: "Cross training"
    case .yoga: "Yoga"
    case .pilates: "Pilates"
    case .flexibility: "Flexibility"
    case .cooldown: "Cooldown"
    case .mindAndBody: "Mind and body"
    case .cardioDance, .socialDance: "Dance"
    case .soccer: "Soccer"
    case .basketball: "Basketball"
    case .tennis: "Tennis"
    case .paddleSports: "Paddling"
    case .martialArts: "Martial arts"
    case .boxing: "Boxing"
    default: "Workout"
    }
  }
}
