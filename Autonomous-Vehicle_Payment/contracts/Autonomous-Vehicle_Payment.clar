;; Autonomous Vehicle Payment Ecosystem Smart Contract
;; Built with Clarinet for Stacks blockchain

;; Constants
(define-constant contract-owner tx-sender)
(define-constant err-owner-only (err u100))
(define-constant err-not-found (err u101))
(define-constant err-unauthorized (err u102))
(define-constant err-insufficient-funds (err u103))
(define-constant err-vehicle-not-registered (err u104))
(define-constant err-trip-not-found (err u105))
(define-constant err-invalid-amount (err u106))
(define-constant err-already-exists (err u107))

;; Data Variables
(define-data-var platform-fee-percentage uint u5) ;; 5% platform fee
(define-data-var total-vehicles uint u0)
(define-data-var total-trips uint u0)
(define-data-var current-timestamp uint u0)

;; Data Maps
(define-map vehicles
  { vehicle-id: (string-ascii 50) }
  {
    owner: principal,
    manufacturer: (string-ascii 100),
    model: (string-ascii 100),
    year: uint,
    license-plate: (string-ascii 20),
    is-active: bool,
    total-earnings: uint,
    trip-count: uint,
    registration-block: uint
  }
)

(define-map trips
  { trip-id: uint }
  {
    vehicle-id: (string-ascii 50),
    passenger: principal,
    start-location: (string-ascii 200),
    end-location: (string-ascii 200),
    distance-km: uint,
    duration-minutes: uint,
    base-fare: uint,
    total-amount: uint,
    platform-fee: uint,
    driver-earnings: uint,
    status: (string-ascii 20), ;; "completed", "cancelled", "disputed"
    timestamp: uint
  }
)

(define-map user-balances
  { user: principal }
  { balance: uint }
)

(define-map vehicle-owners
  { owner: principal }
  { vehicle-ids: (list 50 (string-ascii 50)) }
)

(define-map passenger-trips
  { passenger: principal }
  { trip-ids: (list 100 uint) }
)

;; Read-only functions
(define-read-only (get-vehicle (vehicle-id (string-ascii 50)))
  (map-get? vehicles { vehicle-id: vehicle-id })
)

(define-read-only (get-trip (trip-id uint))
  (map-get? trips { trip-id: trip-id })
)

(define-read-only (get-user-balance (user principal))
  (default-to u0 (get balance (map-get? user-balances { user: user })))
)

(define-read-only (get-platform-fee-percentage)
  (var-get platform-fee-percentage)
)

(define-read-only (get-total-vehicles)
  (var-get total-vehicles)
)

(define-read-only (get-total-trips)
  (var-get total-trips)
)

(define-read-only (calculate-trip-cost (distance-km uint) (duration-minutes uint))
  (let
    (
      (base-rate u50) ;; 50 STX per km
      (time-rate u5)  ;; 5 STX per minute
      (minimum-fare u100) ;; Minimum 100 STX
      (calculated-fare (+ (* distance-km base-rate) (* duration-minutes time-rate)))
    )
    (if (> calculated-fare minimum-fare)
      calculated-fare
      minimum-fare
    )
  )
)

(define-read-only (get-vehicle-owner-vehicles (owner principal))
  (default-to (list) (get vehicle-ids (map-get? vehicle-owners { owner: owner })))
)

(define-read-only (get-passenger-trip-history (passenger principal))
  (default-to (list) (get trip-ids (map-get? passenger-trips { passenger: passenger })))
)

;; Private functions
(define-private (update-vehicle-earnings (vehicle-id (string-ascii 50)) (earnings uint))
  (match (map-get? vehicles { vehicle-id: vehicle-id })
    vehicle-data
    (map-set vehicles
      { vehicle-id: vehicle-id }
      (merge vehicle-data {
        total-earnings: (+ (get total-earnings vehicle-data) earnings),
        trip-count: (+ (get trip-count vehicle-data) u1)
      })
    )
    false
  )
)

(define-private (add-vehicle-to-owner (owner principal) (vehicle-id (string-ascii 50)))
  (let
    (
      (current-vehicles (get-vehicle-owner-vehicles owner))
    )
    (map-set vehicle-owners
      { owner: owner }
      { vehicle-ids: (unwrap! (as-max-len? (append current-vehicles vehicle-id) u50) false) }
    )
  )
)

(define-private (add-trip-to-passenger (passenger principal) (trip-id uint))
  (let
    (
      (current-trips (get-passenger-trip-history passenger))
    )
    (map-set passenger-trips
      { passenger: passenger }
      { trip-ids: (unwrap! (as-max-len? (append current-trips trip-id) u100) false) }
    )
  )
)

;; Public functions

;; Vehicle registration
(define-public (register-vehicle 
  (vehicle-id (string-ascii 50))
  (manufacturer (string-ascii 100))
  (model (string-ascii 100))
  (year uint)
  (license-plate (string-ascii 20))
)
  (let
    (
      (vehicle-exists (is-some (map-get? vehicles { vehicle-id: vehicle-id })))
    )
    (asserts! (not vehicle-exists) err-already-exists)
    (map-set vehicles
      { vehicle-id: vehicle-id }
      {
        owner: tx-sender,
        manufacturer: manufacturer,
        model: model,
        year: year,
        license-plate: license-plate,
        is-active: true,
        total-earnings: u0,
        trip-count: u0,
        registration-block: (var-get current-timestamp)
      }
    )
    (add-vehicle-to-owner tx-sender vehicle-id)
    (var-set total-vehicles (+ (var-get total-vehicles) u1))
    (var-set current-timestamp (+ (var-get current-timestamp) u1))
    (ok vehicle-id)
  )
)

;; Deposit funds to user balance
(define-public (deposit-funds (amount uint))
  (let
    (
      (current-balance (get-user-balance tx-sender))
    )
    (asserts! (> amount u0) err-invalid-amount)
    (try! (stx-transfer? amount tx-sender (as-contract tx-sender)))
    (map-set user-balances
      { user: tx-sender }
      { balance: (+ current-balance amount) }
    )
    (ok (+ current-balance amount))
  )
)

;; Create and pay for a trip
(define-public (create-trip
  (vehicle-id (string-ascii 50))
  (start-location (string-ascii 200))
  (end-location (string-ascii 200))
  (distance-km uint)
  (duration-minutes uint)
)
  (let
    (
      (vehicle-data (unwrap! (map-get? vehicles { vehicle-id: vehicle-id }) err-vehicle-not-registered))
      (passenger-balance (get-user-balance tx-sender))
      (trip-id (+ (var-get total-trips) u1))
      (total-fare (calculate-trip-cost distance-km duration-minutes))
      (platform-fee (/ (* total-fare (var-get platform-fee-percentage)) u100))
      (driver-earnings (- total-fare platform-fee))
      (vehicle-owner (get owner vehicle-data))
    )
    (asserts! (get is-active vehicle-data) err-unauthorized)
    (asserts! (>= passenger-balance total-fare) err-insufficient-funds)
    
    ;; Deduct fare from passenger balance
    (map-set user-balances
      { user: tx-sender }
      { balance: (- passenger-balance total-fare) }
    )
    
    ;; Add earnings to vehicle owner balance
    (let
      (
        (owner-balance (get-user-balance vehicle-owner))
      )
      (map-set user-balances
        { user: vehicle-owner }
        { balance: (+ owner-balance driver-earnings) }
      )
    )
    
    ;; Create trip record
    (map-set trips
      { trip-id: trip-id }
      {
        vehicle-id: vehicle-id,
        passenger: tx-sender,
        start-location: start-location,
        end-location: end-location,
        distance-km: distance-km,
        duration-minutes: duration-minutes,
        base-fare: total-fare,
        total-amount: total-fare,
        platform-fee: platform-fee,
        driver-earnings: driver-earnings,
        status: "completed",
        timestamp: (var-get current-timestamp)
      }
    )
    
    ;; Update vehicle statistics
    (update-vehicle-earnings vehicle-id driver-earnings)
    (add-trip-to-passenger tx-sender trip-id)
    (var-set total-trips trip-id)
    (var-set current-timestamp (+ (var-get current-timestamp) u1))
    
    (ok trip-id)
  )
)

;; Withdraw funds from user balance
(define-public (withdraw-funds (amount uint))
  (let
    (
      (user-balance (get-user-balance tx-sender))
    )
    (asserts! (>= user-balance amount) err-insufficient-funds)
    (asserts! (> amount u0) err-invalid-amount)
    
    (map-set user-balances
      { user: tx-sender }
      { balance: (- user-balance amount) }
    )
    
    (try! (as-contract (stx-transfer? amount tx-sender tx-sender)))
    (ok (- user-balance amount))
  )
)

;; Update vehicle status (activate/deactivate)
(define-public (update-vehicle-status (vehicle-id (string-ascii 50)) (is-active bool))
  (let
    (
      (vehicle-data (unwrap! (map-get? vehicles { vehicle-id: vehicle-id }) err-not-found))
    )
    (asserts! (is-eq tx-sender (get owner vehicle-data)) err-unauthorized)
    (map-set vehicles
      { vehicle-id: vehicle-id }
      (merge vehicle-data { is-active: is-active })
    )
    (ok is-active)
  )
)

;; Admin functions
(define-public (set-platform-fee (new-fee-percentage uint))
  (begin
    (asserts! (is-eq tx-sender contract-owner) err-owner-only)
    (asserts! (<= new-fee-percentage u20) err-invalid-amount) ;; Max 20% fee
    (var-set platform-fee-percentage new-fee-percentage)
    (ok new-fee-percentage)
  )
)

;; Emergency functions
(define-public (emergency-pause-vehicle (vehicle-id (string-ascii 50)))
  (let
    (
      (vehicle-data (unwrap! (map-get? vehicles { vehicle-id: vehicle-id }) err-not-found))
    )
    (asserts! (is-eq tx-sender contract-owner) err-owner-only)
    (map-set vehicles
      { vehicle-id: vehicle-id }
      (merge vehicle-data { is-active: false })
    )
    (ok true)
  )
)

;; Initialize contract (called once during deployment)
(define-public (initialize)
  (begin
    (asserts! (is-eq tx-sender contract-owner) err-owner-only)
    (var-set platform-fee-percentage u5)
    (var-set current-timestamp u1000000) ;; Starting timestamp
    (ok true)
  )
)