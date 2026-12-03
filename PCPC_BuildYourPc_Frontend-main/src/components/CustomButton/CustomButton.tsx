import styles from "./CustomButton.module.css";

interface ButtonProps {
    text: string;
    onClick?: () => void;
    variant?: "primary" | "secondary";
    type?: "button" | "submit";
    disabled?: boolean;
}

export default function CustomButton({
    text, onClick, variant = "secondary", type = "button", disabled,
}: ButtonProps) {
    const className = variant === "primary" ? `${styles.button} ${styles.primary}` : styles.button;
    return <button className={className} type={type} onClick={onClick} disabled={disabled}>{text}</button>;
}
