import { describe, it, expect, beforeEach } from 'vitest';

// Mock Clarinet environment for testing
class MockClarinet {
  constructor() {
    this.contracts = new Map();
    this.accounts = new Map();
    this.currentBlockHeight = 1000000;
  }

  deployContract(name, code, deployer) {
    const contract = new MockContract(name, code, deployer);
    this.contracts.set(name, contract);
    return contract;
  }

  createAccount(name, balance = 1000000) {
    const account = {
      name,
      address: `ST${Math.random().toString(36).substr(2, 30).toUpperCase()}`,
      balance,
      stxBalance: balance
    };
    this.accounts.set(name, account);
    return account;
  }

  getAccount(name) {
    return this.accounts.get(name);
  }
}

class MockContract {
  constructor(name, code, deployer) {
    this.name = name;
    this.deployer = deployer;
    this.storage = new Map();
    this.variables = new Map();
    
    // Initialize contract variables
    this.variables.set('platform-fee-percentage', 5);
    this.variables.set('total-vehicles', 0);
    this.variables.set('total-trips', 0);
    this.variables.set('current-timestamp', 1000000);
  }

  callPublic(functionName, args, sender) {
    return this[functionName]?.(args, sender) || { type: 'err', value: 'function-not-found' };
  }

  callReadOnly(functionName, args) {
    return this[functionName]?.(args) || { type: 'err', value: 'function-not-found' };
  }

  // Mock contract functions
  initialize(args, sender) {
    if (sender.address !== this.deployer.address) {
      return { type: 'err', value: 100 }; // err-owner-only
    }
    return { type: 'ok', value: true };
  }

  'register-vehicle'([vehicleId, manufacturer, model, year, licensePlate], sender) {
    const vehicleKey = `vehicle-${vehicleId}`;
    
    if (this.storage.has(vehicleKey)) {
      return { type: 'err', value: 107 }; // err-already-exists
    }

    const vehicle = {
      owner: sender.address,
      manufacturer,
      model,
      year,
      'license-plate': licensePlate,
      'is-active': true,
      'total-earnings': 0,
      'trip-count': 0,
      'registration-block': this.variables.get('current-timestamp')
    };

    this.storage.set(vehicleKey, vehicle);
    this.variables.set('total-vehicles', this.variables.get('total-vehicles') + 1);
    this.variables.set('current-timestamp', this.variables.get('current-timestamp') + 1);

    return { type: 'ok', value: vehicleId };
  }

  'deposit-funds'([amount], sender) {
    if (amount <= 0) {
      return { type: 'err', value: 106 }; // err-invalid-amount
    }

    const balanceKey = `balance-${sender.address}`;
    const currentBalance = this.storage.get(balanceKey) || 0;
    this.storage.set(balanceKey, currentBalance + amount);

    return { type: 'ok', value: currentBalance + amount };
  }

  'create-trip'([vehicleId, startLocation, endLocation, distanceKm, durationMinutes], sender) {
    const vehicleKey = `vehicle-${vehicleId}`;
    const vehicle = this.storage.get(vehicleKey);
    
    if (!vehicle) {
      return { type: 'err', value: 104 }; // err-vehicle-not-registered
    }

    if (!vehicle['is-active']) {
      return { type: 'err', value: 102 }; // err-unauthorized
    }

    // Calculate trip cost
    const baseFare = Math.max(distanceKm * 50 + durationMinutes * 5, 100);
    const platformFee = Math.floor(baseFare * this.variables.get('platform-fee-percentage') / 100);
    const driverEarnings = baseFare - platformFee;

    // Check passenger balance
    const passengerBalanceKey = `balance-${sender.address}`;
    const passengerBalance = this.storage.get(passengerBalanceKey) || 0;
    
    if (passengerBalance < baseFare) {
      return { type: 'err', value: 103 }; // err-insufficient-funds
    }

    // Process payment
    this.storage.set(passengerBalanceKey, passengerBalance - baseFare);
    
    const ownerBalanceKey = `balance-${vehicle.owner}`;
    const ownerBalance = this.storage.get(ownerBalanceKey) || 0;
    this.storage.set(ownerBalanceKey, ownerBalance + driverEarnings);

    // Create trip
    const tripId = this.variables.get('total-trips') + 1;
    const trip = {
      'vehicle-id': vehicleId,
      passenger: sender.address,
      'start-location': startLocation,
      'end-location': endLocation,
      'distance-km': distanceKm,
      'duration-minutes': durationMinutes,
      'base-fare': baseFare,
      'total-amount': baseFare,
      'platform-fee': platformFee,
      'driver-earnings': driverEarnings,
      status: 'completed',
      timestamp: this.variables.get('current-timestamp')
    };

    this.storage.set(`trip-${tripId}`, trip);
    this.variables.set('total-trips', tripId);
    this.variables.set('current-timestamp', this.variables.get('current-timestamp') + 1);

    // Update vehicle stats
    vehicle['total-earnings'] += driverEarnings;
    vehicle['trip-count'] += 1;
    this.storage.set(vehicleKey, vehicle);

    return { type: 'ok', value: tripId };
  }

  'get-vehicle'([vehicleId]) {
    const vehicle = this.storage.get(`vehicle-${vehicleId}`);
    return vehicle ? { type: 'some', value: vehicle } : { type: 'none' };
  }

  'get-trip'([tripId]) {
    const trip = this.storage.get(`trip-${tripId}`);
    return trip ? { type: 'some', value: trip } : { type: 'none' };
  }

  'get-user-balance'([userAddress]) {
    return { type: 'ok', value: this.storage.get(`balance-${userAddress}`) || 0 };
  }

  'get-total-vehicles'() {
    return { type: 'ok', value: this.variables.get('total-vehicles') };
  }

  'get-total-trips'() {
    return { type: 'ok', value: this.variables.get('total-trips') };
  }
}

describe('Autonomous Vehicle Payment Ecosystem', () => {
  let clarinet;
  let contract;
  let deployer;
  let vehicleOwner;
  let passenger;

  beforeEach(() => {
    clarinet = new MockClarinet();
    deployer = clarinet.createAccount('deployer');
    vehicleOwner = clarinet.createAccount('vehicle-owner');
    passenger = clarinet.createAccount('passenger');
    
    contract = clarinet.deployContract('av-payment', '', deployer);
  });

  describe('Contract Initialization', () => {
    it('should initialize contract successfully', () => {
      const result = contract.callPublic('initialize', [], deployer);
      expect(result.type).toBe('ok');
      expect(result.value).toBe(true);
    });

    it('should only allow owner to initialize', () => {
      const result = contract.callPublic('initialize', [], vehicleOwner);
      expect(result.type).toBe('err');
      expect(result.value).toBe(100); // err-owner-only
    });
  });

  describe('Vehicle Registration', () => {
    beforeEach(() => {
      contract.callPublic('initialize', [], deployer);
    });

    it('should register a new vehicle successfully', () => {
      const result = contract.callPublic('register-vehicle', [
        'AV001',
        'Tesla',
        'Model S',
        2023,
        'ABC123'
      ], vehicleOwner);

      expect(result.type).toBe('ok');
      expect(result.value).toBe('AV001');

      const totalVehicles = contract.callReadOnly('get-total-vehicles', []);
      expect(totalVehicles.value).toBe(1);
    });

    it('should prevent duplicate vehicle registration', () => {
      contract.callPublic('register-vehicle', [
        'AV001',
        'Tesla',
        'Model S',
        2023,
        'ABC123'
      ], vehicleOwner);

      const duplicate = contract.callPublic('register-vehicle', [
        'AV001',
        'BMW',
        'i8',
        2023,
        'XYZ789'
      ], vehicleOwner);

      expect(duplicate.type).toBe('err');
      expect(duplicate.value).toBe(107); // err-already-exists
    });

    it('should retrieve vehicle information', () => {
      contract.callPublic('register-vehicle', [
        'AV001',
        'Tesla',
        'Model S',
        2023,
        'ABC123'
      ], vehicleOwner);

      const vehicle = contract.callReadOnly('get-vehicle', ['AV001']);
      expect(vehicle.type).toBe('some');
      expect(vehicle.value.manufacturer).toBe('Tesla');
      expect(vehicle.value.model).toBe('Model S');
      expect(vehicle.value.owner).toBe(vehicleOwner.address);
    });
  });

  describe('Payment System', () => {
    beforeEach(() => {
      contract.callPublic('initialize', [], deployer);
      contract.callPublic('register-vehicle', [
        'AV001',
        'Tesla',
        'Model S',
        2023,
        'ABC123'
      ], vehicleOwner);
    });

    it('should allow users to deposit funds', () => {
      const result = contract.callPublic('deposit-funds', [5000], passenger);
      expect(result.type).toBe('ok');
      expect(result.value).toBe(5000);

      const balance = contract.callReadOnly('get-user-balance', [passenger.address]);
      expect(balance.value).toBe(5000);
    });

    it('should reject invalid deposit amounts', () => {
      const result = contract.callPublic('deposit-funds', [0], passenger);
      expect(result.type).toBe('err');
      expect(result.value).toBe(106); // err-invalid-amount
    });
  });

  describe('Trip Management', () => {
    beforeEach(() => {
      contract.callPublic('initialize', [], deployer);
      contract.callPublic('register-vehicle', [
        'AV001',
        'Tesla',
        'Model S',
        2023,
        'ABC123'
      ], vehicleOwner);
      contract.callPublic('deposit-funds', [5000], passenger);
    });

    it('should create a trip successfully', () => {
      const result = contract.callPublic('create-trip', [
        'AV001',
        'Downtown',
        'Airport',
        25, // 25 km
        30  // 30 minutes
      ], passenger);

      expect(result.type).toBe('ok');
      expect(result.value).toBe(1); // First trip ID

      const totalTrips = contract.callReadOnly('get-total-trips', []);
      expect(totalTrips.value).toBe(1);
    });

    it('should calculate trip costs correctly', () => {
      contract.callPublic('create-trip', [
        'AV001',
        'Downtown',
        'Airport',
        25, // 25 km
        30  // 30 minutes
      ], passenger);

      const trip = contract.callReadOnly('get-trip', [1]);
      expect(trip.type).toBe('some');
      
      // Expected cost: 25 * 50 + 30 * 5 = 1400 STX
      expect(trip.value['base-fare']).toBe(1400);
      expect(trip.value['platform-fee']).toBe(70); // 5% of 1400
      expect(trip.value['driver-earnings']).toBe(1330);
    });

    it('should reject trips for unregistered vehicles', () => {
      const result = contract.callPublic('create-trip', [
        'INVALID',
        'Downtown',
        'Airport',
        25,
        30
      ], passenger);

      expect(result.type).toBe('err');
      expect(result.value).toBe(104); // err-vehicle-not-registered
    });

    it('should reject trips with insufficient funds', () => {
      // Create passenger with low balance
      const poorPassenger = clarinet.createAccount('poor-passenger');
      contract.callPublic('deposit-funds', [50], poorPassenger);

      const result = contract.callPublic('create-trip', [
        'AV001',
        'Downtown',
        'Airport',
        25,
        30
      ], poorPassenger);

      expect(result.type).toBe('err');
      expect(result.value).toBe(103); // err-insufficient-funds
    });

    it('should update vehicle earnings after trip', () => {
      contract.callPublic('create-trip', [
        'AV001',
        'Downtown',
        'Airport',
        25,
        30
      ], passenger);

      const vehicle = contract.callReadOnly('get-vehicle', ['AV001']);
      expect(vehicle.value['total-earnings']).toBe(1330);
      expect(vehicle.value['trip-count']).toBe(1);
    });

    it('should transfer funds correctly between passenger and vehicle owner', () => {
      const initialPassengerBalance = contract.callReadOnly('get-user-balance', [passenger.address]);
      const initialOwnerBalance = contract.callReadOnly('get-user-balance', [vehicleOwner.address]);

      contract.callPublic('create-trip', [
        'AV001',
        'Downtown',
        'Airport',
        25,
        30
      ], passenger);

      const finalPassengerBalance = contract.callReadOnly('get-user-balance', [passenger.address]);
      const finalOwnerBalance = contract.callReadOnly('get-user-balance', [vehicleOwner.address]);

      expect(finalPassengerBalance.value).toBe(initialPassengerBalance.value - 1400);
      expect(finalOwnerBalance.value).toBe(initialOwnerBalance.value + 1330);
    });
  });
});