// Controller support for Nightfall Island
// Add this to the game's JavaScript code

class ControllerHandler {
    constructor() {
        this.gamepad = null;
        this.connected = false;
        this.lastUpdate = 0;
        this.deadZone = 0.1;
        this.buttonStates = {};
        this.axisStates = {};
        
        // Button mappings for Xbox/PS5 controllers
        this.buttonMap = {
            'a': 0,    // A button (shoot)
            'b': 1,    // B button (reload)
            'x': 2,    // X button (use item)
            'y': 3,    // Y button (grenade)
            'lb': 4,   // Left bumper
            'rb': 5,   // Right bumper
            'lt': 6,   // Left trigger
            'rt': 7,   // Right trigger
            'back': 8, // Back button
            'start': 9, // Start button
            'ls': 10,  // Left stick button
            'rs': 11,  // Right stick button
            'dpad_up': 12,
            'dpad_down': 13,
            'dpad_left': 14,
            'dpad_right': 15
        };
        
        // Axis mappings
        this.axisMap = {
            'left_stick_x': 0,
            'left_stick_y': 1,
            'right_stick_x': 2,
            'right_stick_y': 3,
            'left_trigger': 4,
            'right_trigger': 5
        };
    }
    
    // Check for connected gamepads
    checkGamepads() {
        const gamepads = navigator.getGamepads ? navigator.getGamepads() : 
                        (navigator.webkitGetGamepads ? navigator.webkitGetGamepads() : []);
        
        for (let i = 0; i < gamepads.length; i++) {
            if (gamepads[i] && gamepads[i].connected) {
                this.gamepad = gamepads[i];
                this.connected = true;
                return true;
            }
        }
        this.connected = false;
        this.gamepad = null;
        return false;
    }
    
    // Update controller state
    update() {
        if (!this.checkGamepads()) {
            return;
        }
        
        const now = performance.now();
        if (now - this.lastUpdate < 16) { // ~60fps
            return;
        }
        this.lastUpdate = now;
        
        // Update button states
        for (let i = 0; i < this.gamepad.buttons.length; i++) {
            const button = this.gamepad.buttons[i];
            this.buttonStates[i] = button.pressed || button.value > 0.5;
        }
        
        // Update axis states
        for (let i = 0; i < this.gamepad.axes.length; i++) {
            let value = this.gamepad.axes[i];
            // Apply dead zone
            if (Math.abs(value) < this.deadZone) {
                value = 0;
            }
            this.axisStates[i] = value;
        }
    }
    
    // Get button state
    getButton(buttonName) {
        const buttonIndex = this.buttonMap[buttonName];
        if (buttonIndex === undefined || !this.connected) return false;
        return this.buttonStates[buttonIndex] || false;
    }
    
    // Get axis value
    getAxis(axisName) {
        const axisIndex = this.axisMap[axisName];
        if (axisIndex === undefined || !this.connected) return 0;
        return this.axisStates[axisIndex] || 0;
    }
    
    // Check if controller is connected
    isConnected() {
        return this.connected;
    }
    
    // Get controller name
    getName() {
        if (this.gamepad) {
            return this.gamepad.id;
        }
        return null;
    }
}

// Export the ControllerHandler class
export { ControllerHandler };
