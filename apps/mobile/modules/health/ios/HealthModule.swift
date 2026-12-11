import ExpoModulesCore
import HealthKit
import UIKit

/// Apple Health for the app (`modules/health/index.ts`): Health's permission sheet, the daily summaries
/// (`HealthReader`), and an `onChange` event when Health has new sleep, steps or workouts, in the background too.
///
/// Health wakes the app at most hourly with an observer query's update and waits for its completion handler. The
/// handlers are held until the app says it has sent (`handled`), or for `holdSeconds` at most: a handler never called
/// makes Health wake the app less and less, and the system ends a background launch soon after.
public final class HealthModule: Module {
  private let store = HKHealthStore()
  /// Everything below is read and changed on this queue only.
  private let queue = DispatchQueue(label: "opensecond.health")
  private var observers: [HKObserverQuery] = []
  private var waiting: [() -> Void] = []
  private var listening = false
  /// Health woke the app before the app listened: told once it does.
  private var missed = false
  private static let holdSeconds = 25.0

  public func definition() -> ModuleDefinition {
    Name("OpenSecondHealth")

    Events("onChange")

    OnStartObserving("onChange") {
      self.queue.async {
        self.listening = true
        if self.missed {
          self.missed = false
          self.sendEvent("onChange", [:])
        }
      }
    }

    OnStopObserving("onChange") {
      self.queue.async { self.listening = false }
    }

    Function("isAvailable") { () -> Bool in
      HKHealthStore.isHealthDataAvailable()
    }

    // Health's sheet shows only for types never asked about; afterwards this returns at once. Health never says whether
    // reading was allowed: a refused type reads as no data.
    AsyncFunction("requestAccess") { () async throws -> Bool in
      guard HKHealthStore.isHealthDataAvailable() else { return false }
      try await self.store.requestAuthorization(toShare: [], read: HealthReader.readTypes)
      return true
    }

    // The days as JSON text (`{"locked":true}` while the phone is locked, `{"days":null}` when nothing could be read).
    AsyncFunction("readDays") { (count: Int) async throws -> String in
      let unlocked = await MainActor.run { UIApplication.shared.isProtectedDataAvailable }
      guard unlocked else { return #"{"locked":true}"# }
      let days = await HealthReader.days(store: self.store, count: count)
      let body: [String: Any] = ["days": days.map { $0 as Any } ?? NSNull()]
      let data = try JSONSerialization.data(withJSONObject: body)
      return String(decoding: data, as: UTF8.self)
    }

    Function("watch") {
      self.queue.async { self.watch() }
    }

    Function("unwatch") {
      self.queue.async { self.unwatch() }
    }

    Function("handled") {
      self.queue.async { self.release() }
    }
  }

  private func watch() {
    guard observers.isEmpty, HKHealthStore.isHealthDataAvailable() else { return }
    for type in HealthReader.wakeTypes {
      // Each observer also fires once right away: the app's sending turns those into one send.
      let query = HKObserverQuery(sampleType: type, predicate: nil) { [weak self] _, done, error in
        guard let self, error == nil else {
          done()
          return
        }
        self.queue.async { self.changed(done) }
      }
      store.execute(query)
      observers.append(query)
      store.enableBackgroundDelivery(for: type, frequency: .hourly) { _, _ in }
    }
  }

  private func unwatch() {
    observers.forEach(store.stop)
    observers = []
    release()
    store.disableAllBackgroundDelivery { _, _ in }
  }

  private func changed(_ done: @escaping () -> Void) {
    guard listening else {
      missed = true
      done()
      return
    }
    waiting.append(done)
    if waiting.count == 1 {
      queue.asyncAfter(deadline: .now() + Self.holdSeconds) { self.release() }
    }
    sendEvent("onChange", [:])
  }

  private func release() {
    let held = waiting
    waiting = []
    held.forEach { $0() }
  }
}
