import React from "react";
import styles from "./CustomButton.module.css";

interface ButtonProps {
    text: string;
    onClick?: () => void;
    disabled?: boolean;
}

const CustomButton: React.FC<ButtonProps> = ({ text, onClick, disabled }) => {
    return (
        <button className={styles.button} onClick={onClick} disabled={disabled}>
            {text}
        </button>
    );
};

export default CustomButton;
