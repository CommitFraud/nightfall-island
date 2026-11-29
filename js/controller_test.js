// Simple test to verify controller integration
console.log("Controller integration test started");

// Check if ControllerHandler is available
if (typeof ControllerHandler !== 'undefined') {
    console.log("✓ ControllerHandler class is available");
    
    // Create a test instance
    const testController = new ControllerHandler();
    console.log("✓ ControllerHandler instance created successfully");
    
    // Test basic methods
    console.log("✓ isConnected():", testController.isConnected());
    console.log("✓ getName():", testController.getName());
    
    // Test axis and button mappings
    console.log("✓ Button mappings:", testController.buttonMap);
    console.log("✓ Axis mappings:", testController.axisMap);
    
    console.log("Controller integration test completed successfully!");
} else {
    console.log("✗ ControllerHandler class is NOT available");
}